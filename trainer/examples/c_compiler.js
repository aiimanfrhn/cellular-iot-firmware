/* Worked examples for the "C and the compiler" study guide. See examples.js. */
export default [
  {
    id: 'c-volatile-status-register',
    title: 'Polling a status register through volatile',
    explain: `The register is simulated with a plain array, but it is reached through a
<code>volatile</code> pointer exactly as on a chip, so every test of <code>UART_SR</code> is a real
load. Without <code>volatile</code> the compiler may read it once and spin forever on the cached value.
Note <code>const volatile</code> for the status register: this code may not write it, yet it still
changes. In an interview, add that <code>volatile</code> does not make <code>count++</code> atomic.`,
    code: `#include <stdint.h>
#include <stdio.h>

/* On a real chip: #define UART_SR (*(const volatile uint32_t *)0x40011000u)
   Here a plain array stands in for the peripheral's registers. */
static uint32_t fake_regs[2];                 /* [0] status, [1] data */
#define UART_SR  (*(const volatile uint32_t *)&fake_regs[0])
#define UART_DR  (*(volatile uint32_t *)&fake_regs[1])
#define SR_RXNE  (1u << 5)                    /* "receive buffer not empty" */

/* Stands in for the hardware: a byte arrives during the third poll. */
static void hardware_step(int poll)
{
    if (poll == 3) {
        fake_regs[1] = 'A';
        fake_regs[0] |= SR_RXNE;
    }
}

int main(void)
{
    int polls = 0;

    /* volatile: each loop test is a fresh load from the register.
       On a chip nothing in the code changes it, so without volatile
       the compiler could hoist the load and loop forever. */
    while ((UART_SR & SR_RXNE) == 0u) {
        polls++;
        hardware_step(polls);
    }
    uint32_t byte = UART_DR;
    printf("RXNE set after %d polls, data '%c'\\n", polls, (char)byte);

    /* UART_SR = 0;   does not compile: the status register is const volatile */
    return 0;
}
`,
    prints: `RXNE set after 3 polls, data 'A'\n`,
  },
  {
    id: 'c-promotion-surprise',
    title: 'Integer promotion and signed/unsigned surprises',
    explain: `Anything smaller than <code>int</code> is promoted to <code>int</code> before arithmetic, so
<code>a + b</code> is 300 and <code>~mask</code> is negative; the value only wraps when you narrow it.
When <code>-1</code> meets an <code>unsigned int</code>, the <b>usual arithmetic conversions</b> turn it into
4294967295, so the comparison is false. The last two lines show how to avoid undefined behaviour:
<code>1u &lt;&lt; 31</code> instead of <code>1 &lt;&lt; 31</code>, and widening before a multiply.`,
    code: `#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>

int main(void)
{
    uint8_t a = 200, b = 100;
    int sum = a + b;                       /* both promoted to int: 300 */
    uint8_t stored = (uint8_t)(a + b);     /* wraps only when narrowed: 44 */
    printf("a + b = %d, stored in uint8_t = %u\\n", sum, (unsigned)stored);

    uint8_t mask = 0x0F;                   /* ~ works on the promoted int */
    printf("~mask = %d, (uint8_t)~mask = 0x%02X\\n", ~mask, (unsigned)(uint8_t)~mask);

    int i = -1;
    unsigned int u = 1;
    /* Writing i < u converts i to unsigned silently (-Wextra warns, so the
       cast the compiler would insert is written out here). */
    if ((unsigned int)i < u)
        printf("-1 < 1u is true\\n");
    else
        printf("-1 < 1u is false: -1 converts to %u\\n", (unsigned int)i);

    /* 1 << 31 shifts into the sign bit of int: undefined. Use unsigned. */
    uint32_t top = 1u << 31;
    printf("1u << 31 = 0x%08" PRIX32 "\\n", top);

    /* x * x would multiply two promoted ints: 65535 * 65535 overflows int,
       which is undefined. Widen one operand first. */
    uint16_t x = 65535;
    uint32_t sq = (uint32_t)x * x;
    printf("(uint32_t)x * x = %" PRIu32 "\\n", sq);
    return 0;
}
`,
    prints: `a + b = 300, stored in uint8_t = 44
~mask = -16, (uint8_t)~mask = 0xF0
-1 < 1u is false: -1 converts to 4294967295
1u << 31 = 0x80000000
(uint32_t)x * x = 4294836225
`,
  },
  {
    id: 'c-struct-padding',
    title: 'Struct padding with offsetof',
    explain: `Each member sits at a multiple of its own alignment, and the struct size is rounded up to
its largest alignment, so the same three members take 12 bytes or 8 depending on order.
<code>offsetof</code> and <code>sizeof</code> let you check the layout instead of guessing.
The <code>uint64_t</code> case is ABI dependent: it is 8-byte aligned here (wasm32, and Arm EABI) but
only 4-byte aligned on 32-bit x86, a classic reason not to share raw structs across platforms.`,
    code: `#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

struct bad   { uint8_t a; uint32_t b; uint8_t c; };   /* small, big, small */
struct good  { uint32_t b; uint8_t a; uint8_t c; };   /* largest first */
struct stamp { uint8_t tag; uint64_t time; uint16_t len; };

/* Print one member's offset and size. sizeof does not evaluate its
   operand, so ((T *)0)->m is never actually dereferenced. */
#define SHOW(T, m) printf("  %-4s offset %2zu, size %zu\\n", #m, \\
                          offsetof(T, m), sizeof(((T *)0)->m))

int main(void)
{
    printf("struct bad: sizeof %zu\\n", sizeof(struct bad));
    SHOW(struct bad, a); SHOW(struct bad, b); SHOW(struct bad, c);

    printf("struct good: sizeof %zu\\n", sizeof(struct good));
    SHOW(struct good, b); SHOW(struct good, a); SHOW(struct good, c);

    printf("struct stamp: sizeof %zu\\n", sizeof(struct stamp));
    SHOW(struct stamp, tag); SHOW(struct stamp, time); SHOW(struct stamp, len);
    return 0;
}
`,
    prints: `struct bad: sizeof 12
  a    offset  0, size 1
  b    offset  4, size 4
  c    offset  8, size 1
struct good: sizeof 8
  b    offset  0, size 4
  a    offset  4, size 1
  c    offset  5, size 1
struct stamp: sizeof 24
  tag  offset  0, size 1
  time offset  8, size 8
  len  offset 16, size 2
`,
  },
  {
    id: 'c-macros-and-static',
    title: 'Macro pitfalls and static locals',
    explain: `A macro substitutes text, so <code>SQUARE_BAD(a + 1)</code> becomes <code>a + 1 * a + 1</code>.
Parenthesising fixes precedence but still evaluates the argument twice; a <code>static inline</code>
function evaluates it once and is type checked. The <code>static</code> local in <code>next_id()</code>
is initialised once and keeps its value between calls, because it lives in .data, not on the stack.`,
    code: `#include <stdio.h>

#define SQUARE_BAD(x) x * x
#define SQUARE(x)     ((x) * (x))
static inline int square(int x) { return x * x; }

static int next_id(void)
{
    static int id = 100;   /* initialised once, before main; lives in .data */
    return id++;
}

int main(void)
{
    int a = 3;
    printf("SQUARE_BAD(a + 1) = %d\\n", SQUARE_BAD(a + 1));   /* a + 1 * a + 1 */
    printf("SQUARE(a + 1)     = %d\\n", SQUARE(a + 1));

    /* SQUARE(n++) expands to ((n++) * (n++)): two unsequenced changes
       to n, which is undefined. The function evaluates n++ once. */
    int n = 3;
    int r = square(n++);
    printf("square(n++)       = %d, n is now %d\\n", r, n);

    int first = next_id();
    int second = next_id();
    int third = next_id();
    printf("next_id: %d %d %d\\n", first, second, third);
    return 0;
}
`,
    prints: `SQUARE_BAD(a + 1) = 7
SQUARE(a + 1)     = 16
square(n++)       = 9, n is now 4
next_id: 100 101 102
`,
  },
];
