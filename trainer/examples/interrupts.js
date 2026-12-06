/* Worked examples for the "Interrupts and concurrency" study guide. See examples.js.
   The interrupt controller is simulated: an "interrupt" is a function call made at
   a chosen moment, so each race is shown deterministically. */
export default [
  {
    id: 'irq-clear-the-flag',
    title: 'Forgetting to clear a level-triggered flag',
    explain: `The simulated controller re-enters the handler for as long as the status flag stays set,
which is what a level-style interrupt does on real hardware. Without the clear, the ISR runs again
the moment it returns and the main code never gets the CPU (here it is capped at five to show it).
The good handler clears the source first, captures its data, and returns.`,
    code: `#include <stdint.h>
#include <stdio.h>

static volatile uint32_t TIM_SR;       /* simulated status register */
#define TIM_SR_UIF 1u                  /* update flag: stays set until cleared */

static volatile uint32_t ticks;
static int clear_flag;

static void tim_isr(void)
{
    if (clear_flag)
        TIM_SR &= ~TIM_SR_UIF;         /* clear the source first */
    ticks++;                           /* capture, signal, return */
}

/* Simulated NVIC: while the flag is set, the handler is entered again as
   soon as it returns. Real hardware has no limit; we stop at 5. */
static int run_pending(void)
{
    int entries = 0;
    while ((TIM_SR & TIM_SR_UIF) != 0u && entries < 5) {
        tim_isr();
        entries++;
    }
    return entries;
}

int main(void)
{
    clear_flag = 0;
    TIM_SR |= TIM_SR_UIF;              /* the timer overflows once */
    int n = run_pending();
    printf("flag not cleared: ISR entered %d times (and would never stop)\\n", n);

    clear_flag = 1;
    TIM_SR = 0;
    TIM_SR |= TIM_SR_UIF;
    n = run_pending();
    printf("flag cleared:     ISR entered %d time\\n", n);
    return 0;
}
`,
    prints: `flag not cleared: ISR entered 5 times (and would never stop)
flag cleared:     ISR entered 1 time
`,
  },
  {
    id: 'irq-rmw-lost-update',
    title: 'A read-modify-write race, shown step by step',
    explain: `<code>count++</code> is really load, add, store. Here the interrupt is made to land between the
load and the store, so the main loop writes back a stale value and the ISR's increment is lost, even
though <code>count</code> is <code>volatile</code>. With interrupts masked, the request is not lost: it stays
<b>pending</b> and the ISR runs as soon as the mask is lifted, so both updates count.`,
    code: `#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>

static volatile uint32_t count;
static int primask;                    /* simulated PRIMASK: 1 = masked */
static int pending;                    /* request that arrived while masked */

static void uart_isr(void) { count++; }

/* The hardware raises the interrupt: run it now, or later if masked. */
static void irq_request(void)
{
    if (primask) pending = 1;
    else uart_isr();
}

static void disable_irq(void) { primask = 1; }
static void enable_irq(void)
{
    primask = 0;
    if (pending) { pending = 0; uart_isr(); }   /* pending ISR runs now */
}

/* count++ written out as the three steps the CPU really performs. */
static void main_increment(int protect)
{
    if (protect) disable_irq();
    uint32_t tmp = count;              /* load */
    irq_request();                     /* the interrupt lands here */
    tmp = tmp + 1u;                    /* add */
    count = tmp;                       /* store: overwrites the ISR's update */
    if (protect) enable_irq();
}

int main(void)
{
    count = 0;
    main_increment(0);
    printf("unprotected: count = %" PRIu32 " (expected 2, one update lost)\\n", count);

    count = 0;
    main_increment(1);
    printf("protected:   count = %" PRIu32 " (ISR was pending until unmask)\\n", count);
    return 0;
}
`,
    prints: `unprotected: count = 1 (expected 2, one update lost)
protected:   count = 2 (ISR was pending until unmask)
`,
  },
  {
    id: 'irq-nested-critical-section',
    title: 'Critical sections must save and restore PRIMASK',
    explain: `<code>helper_bad</code> ends its critical section with <code>enable_irq()</code>, so when it is
called from inside the caller's critical section it silently re-enables interrupts and the rest of
the caller's protected code is exposed. <code>helper_good</code> saves the previous mask and restores it,
so it is correct whether interrupts were masked or not. On Cortex-M that is
<code>__get_PRIMASK()</code> / <code>__set_PRIMASK(saved)</code>.`,
    code: `#include <stdint.h>
#include <stdio.h>

static uint32_t primask;               /* simulated PRIMASK: 1 = masked */
static uint32_t get_primask(void)      { return primask; }
static void set_primask(uint32_t v)    { primask = v; }
static void disable_irq(void)          { primask = 1; }
static void enable_irq(void)           { primask = 0; }

static const char *state(void) { return primask ? "masked" : "ENABLED"; }

static void helper_bad(void)
{
    disable_irq();
    /* ... touch shared data ... */
    enable_irq();                      /* bug: ignores the caller's state */
}

static void helper_good(void)
{
    uint32_t saved = get_primask();
    disable_irq();
    /* ... touch shared data ... */
    set_primask(saved);                /* back to whatever it was */
}

int main(void)
{
    disable_irq();                     /* caller's own critical section */
    helper_bad();
    printf("caller masked, after helper_bad:  interrupts %s (bug)\\n", state());
    enable_irq();

    disable_irq();
    helper_good();
    printf("caller masked, after helper_good: interrupts %s\\n", state());
    enable_irq();

    helper_good();
    printf("from normal code, after helper_good: interrupts %s\\n", state());
    return 0;
}
`,
    prints: `caller masked, after helper_bad:  interrupts ENABLED (bug)
caller masked, after helper_good: interrupts masked
from normal code, after helper_good: interrupts ENABLED
`,
  },
  {
    id: 'irq-spsc-ring-buffer',
    title: 'A lock-free ring buffer between an ISR and the main loop',
    explain: `Only the ISR writes <code>head</code> and only the main loop writes <code>tail</code>, so on a
single core neither side needs to mask interrupts. The indices run freely and wrap as unsigned
numbers (defined behaviour), so <code>head - tail</code> is always the fill level; they start near
<code>UINT32_MAX</code> here to prove it. The ISR writes the byte before publishing the new
<code>head</code>, and drops data when full rather than overwriting what main has not read.`,
    code: `#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>

#define RB_SIZE 8u                     /* power of two: wrap with a mask */
static volatile uint8_t rb_buf[RB_SIZE];
static volatile uint32_t rb_head = UINT32_MAX - 2u;  /* written only by ISR */
static volatile uint32_t rb_tail = UINT32_MAX - 2u;  /* written only by main */
static uint32_t dropped;

static void uart_rx_isr(uint8_t byte)  /* producer: called "by hardware" */
{
    uint32_t head = rb_head;
    if (head - rb_tail == RB_SIZE) {   /* full: unsigned maths survives wrap */
        dropped++;
        return;
    }
    rb_buf[head & (RB_SIZE - 1u)] = byte;
    rb_head = head + 1u;               /* publish only after the data */
}

static int rb_get(uint8_t *out)        /* consumer: main loop */
{
    uint32_t tail = rb_tail;
    if (tail == rb_head)
        return 0;                      /* empty */
    *out = rb_buf[tail & (RB_SIZE - 1u)];
    rb_tail = tail + 1u;
    return 1;
}

static void receive(const char *s)     /* bytes arriving on the UART */
{
    for (; *s != '\\0'; s++)
        uart_rx_isr((uint8_t)*s);
}

int main(void)
{
    uint8_t c;
    receive("hello");
    printf("main read: \\"");
    for (int i = 0; i < 3 && rb_get(&c); i++) putchar(c);
    printf("\\"\\n");

    receive(" world!");                /* 2 unread + 7 new: one too many */
    printf("main read: \\"");
    while (rb_get(&c)) putchar(c);
    printf("\\"\\n");
    printf("dropped %" PRIu32 " byte(s) while full\\n", dropped);
    return 0;
}
`,
    prints: `main read: "hel"
main read: "lo world"
dropped 1 byte(s) while full
`,
  },
];
