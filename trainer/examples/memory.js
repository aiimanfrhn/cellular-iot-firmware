/* Worked examples for the embedded memory study guide; see examples.js for the format. */
export default [
  {
    id: 'memory-startup-sections',
    title: 'What the reset handler does to .data and .bss',
    explain: `RAM holds garbage at power-up, so before <code>main</code> the reset handler <b>copies .data</b> initial values from flash and <b>zeroes .bss</b>. That is why <code>boot_count</code> reads 7 and <code>error_count</code> reads 0 without any code in <code>main</code> setting them. Note the flash cost: .data needs its initial values stored in flash, .bss needs none, and <code>const</code> data stays in flash and uses no RAM.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <inttypes.h>

const char banner[] = "v1.2";   /* .rodata: flash only, never copied */
uint32_t boot_count = 7;        /* .data: RAM, initial value 7 kept in flash */
uint32_t error_count;           /* .bss: RAM, zeroed at start-up, no flash */

/* Simulate what the linker and reset handler do for two .data words and
   four .bss words. RAM words 0-1 are .data, words 2-5 are .bss. */
static const uint32_t flash_data_image[2] = { 7, 0x1234 };  /* load address */
static uint32_t ram[6];                                     /* run address */

static void reset_handler(void) {
    /* 1. Cortex-M hardware already loaded SP from the vector table. */
    for (int i = 0; i < 2; i++) ram[i] = flash_data_image[i];  /* 2. copy .data */
    for (int i = 2; i < 6; i++) ram[i] = 0;                    /* 3. zero .bss */
    /* 4. SystemInit() sets up clocks, constructors run, then main(). */
}

static void dump(const char *when) {
    printf("%-12s", when);
    for (int i = 0; i < 6; i++) printf(" %08" PRIX32, ram[i]);
    printf("\n");
}

int main(void) {
    int local = 3;                       /* stack: exists only while main runs */
    for (int i = 0; i < 6; i++) ram[i] = 0xDEADBEEFu;  /* garbage at power-up */
    dump("power-up");
    reset_handler();
    dump("after reset");
    printf("banner=%s boot_count=%" PRIu32 " error_count=%" PRIu32 " local=%d\n",
           banner, boot_count, error_count, local);
    return 0;
}
`,
    prints: 'power-up     DEADBEEF DEADBEEF DEADBEEF DEADBEEF DEADBEEF DEADBEEF\nafter reset  00000007 00001234 00000000 00000000 00000000 00000000\nbanner=v1.2 boot_count=7 error_count=0 local=3\n',
  },
  {
    id: 'memory-stack-high-water',
    title: 'Measuring stack use by painting the stack',
    explain: `The stack is filled with a known pattern (<code>0xA5</code>) at start-up; later, the bytes still holding the pattern show how close the task ever came to the end. Recursion uses <b>one frame per call</b>, so the same sum that is harmless at n=10 overflows a 1 KB stack at n=25, while the loop needs one frame for any n. On real hardware an overflow silently corrupts whatever lies next in RAM, which is why "random crashes" should make you check the high-water mark first.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <inttypes.h>

#define STACK_BYTES 1024u
#define FRAME_BYTES 48u    /* assumed frame: locals, saved registers, return address */
#define PAINT 0xA5u

static uint8_t stack[STACK_BYTES];   /* a simulated task stack, growing down */
static unsigned depth, max_depth;

static uint32_t sum_rec(uint32_t n) {        /* one new frame per call */
    if (++depth > max_depth) max_depth = depth;
    uint32_t r = (n == 0) ? 0 : n + sum_rec(n - 1);
    depth--;
    return r;
}

static uint32_t sum_iter(uint32_t n) {       /* one frame, whatever n is */
    uint32_t r = 0;
    while (n) r += n--;
    return r;
}

/* Paint at start-up, then let 'frames' frames overwrite from the top down. */
static unsigned free_after(unsigned frames) {
    memset(stack, PAINT, sizeof stack);
    unsigned used = frames * FRAME_BYTES;
    if (used > STACK_BYTES) used = STACK_BYTES;  /* real hardware keeps going */
    memset(stack + STACK_BYTES - used, 0, used);
    unsigned untouched = 0;                      /* high-water mark scan */
    while (untouched < STACK_BYTES && stack[untouched] == PAINT) untouched++;
    return untouched;
}

static void report(const char *how, uint32_t n, uint32_t sum, unsigned frames) {
    unsigned left = free_after(frames);
    printf("%-9s n=%2" PRIu32 " sum=%3" PRIu32 " frames=%2u free=%4u bytes%s\n",
           how, n, sum, frames, left, left == 0 ? "  OVERFLOW" : "");
}

int main(void) {
    uint32_t s = sum_rec(10);
    report("recursive", 10, s, max_depth);
    max_depth = 0;
    s = sum_rec(25);
    report("recursive", 25, s, max_depth);
    report("loop", 25, sum_iter(25), 1);
    return 0;
}
`,
    prints: 'recursive n=10 sum= 55 frames=11 free= 496 bytes\nrecursive n=25 sum=325 frames=26 free=   0 bytes  OVERFLOW\nloop      n=25 sum=325 frames= 1 free= 976 bytes\n',
  },
  {
    id: 'memory-fragmentation-pool',
    title: 'Heap fragmentation versus a fixed-size block pool',
    explain: `After freeing every other block the heap has 64 bytes free in total, yet a 32-byte request fails because <b>no single free run</b> is big enough: that is fragmentation. A pool of equal-sized blocks cannot fragment, and <code>pool_get</code>/<code>pool_put</code> are a couple of assignments, so they take constant time. This is why firmware standards prefer static allocation or block pools to <code>malloc</code> after start-up.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <stddef.h>

/* A tiny first-fit heap: 8 units of 16 bytes. '.' = free, letter = owner. */
#define UNITS 8
static char heap[UNITS + 1] = "........";

static int heap_alloc(char owner, int units) {
    for (int s = 0; s + units <= UNITS; s++) {
        int fits = 1;
        for (int i = 0; i < units; i++) if (heap[s + i] != '.') fits = 0;
        if (fits) { for (int i = 0; i < units; i++) heap[s + i] = owner; return s; }
    }
    return -1;                               /* no contiguous run big enough */
}
static void heap_free(char owner) {
    for (int i = 0; i < UNITS; i++) if (heap[i] == owner) heap[i] = '.';
}

/* A block pool: every block the same size, free blocks linked by index. */
#define BLOCKS 4
struct block { uint8_t data[32]; };
static struct block pool[BLOCKS];
static int next_free[BLOCKS] = { 1, 2, 3, -1 };
static int pool_head = 0;

static struct block *pool_get(void) {        /* O(1), never fragments */
    if (pool_head < 0) return NULL;
    int i = pool_head;
    pool_head = next_free[i];
    return &pool[i];
}
static void pool_put(struct block *b) {
    int i = (int)(b - pool);
    next_free[i] = pool_head;
    pool_head = i;
}

int main(void) {
    for (char c = 'A'; c <= 'H'; c++) heap_alloc(c, 1);   /* fill the heap */
    heap_free('B'); heap_free('D'); heap_free('F'); heap_free('H');
    printf("heap %s: 64 bytes free, 32-byte alloc -> %d\n", heap, heap_alloc('X', 2));

    struct block *b[BLOCKS];
    for (int i = 0; i < BLOCKS; i++) b[i] = pool_get();
    pool_put(b[1]);
    pool_put(b[3]);
    struct block *again = pool_get();
    printf("pool: freed blocks 1 and 3, next get -> block %d\n", (int)(again - pool));
    return 0;
}
`,
    prints: 'heap A.C.E.G.: 64 bytes free, 32-byte alloc -> -1\npool: freed blocks 1 and 3, next get -> block 3\n',
  },
  {
    id: 'memory-register-struct',
    title: 'A peripheral register struct and unaligned reads',
    explain: `A struct of <code>volatile uint32_t</code> fields mirrors the datasheet's register map, and <code>_Static_assert</code> with <code>offsetof</code> proves each offset at compile time. <code>|=</code> and <code>&amp;= ~</code> are read-modify-writes that change only the chosen bits, but they are <b>not atomic</b>, so guard them if an ISR writes the same register. Reading a 32-bit value at an odd offset with a cast would be a misaligned access (undefined behaviour, and a fault on Cortex-M0); <code>memcpy</code> is always safe.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <inttypes.h>

/* A made-up UART block, laid out as the datasheet lists it. */
typedef struct {
    volatile uint32_t SR;    /* 0x00 status */
    volatile uint32_t DR;    /* 0x04 data */
    volatile uint32_t BRR;   /* 0x08 baud rate */
    volatile uint32_t CR1;   /* 0x0C control */
} uart_regs;

_Static_assert(offsetof(uart_regs, CR1) == 0x0C, "CR1 must sit at offset 0x0C");

/* On target: #define UART1 ((uart_regs *)0x40011000u). Here: ordinary RAM. */
static uart_regs fake_uart1;
#define UART1 (&fake_uart1)

#define CR1_UE (1u << 13)    /* UART enable */
#define CR1_TE (1u << 3)     /* transmitter enable */
#define CR1_RE (1u << 2)     /* receiver enable */

int main(void) {
    UART1->CR1 = CR1_TE | CR1_RE;
    printf("CR1             = 0x%08" PRIX32 "\n", UART1->CR1);
    UART1->CR1 |= CR1_UE;              /* read, set bit 13, write back */
    printf("CR1 |= UE       = 0x%08" PRIX32 "\n", UART1->CR1);
    UART1->CR1 &= ~CR1_TE;             /* read, clear bit 3, write back */
    printf("CR1 &= ~TE      = 0x%08" PRIX32 "\n", UART1->CR1);

    /* A received frame: one header byte, then a 32-bit little-endian value. */
    const uint8_t frame[5] = { 0xAA, 0x78, 0x56, 0x34, 0x12 };
    uint32_t value;
    /* value = *(const uint32_t *)&frame[1];  misaligned: undefined behaviour */
    memcpy(&value, &frame[1], sizeof value);   /* safe at any offset; host order is LE */
    printf("value at byte 1 = 0x%08" PRIX32 "\n", value);
    return 0;
}
`,
    prints: 'CR1             = 0x0000000C\nCR1 |= UE       = 0x0000200C\nCR1 &= ~TE      = 0x00002004\nvalue at byte 1 = 0x12345678\n',
  },
];
