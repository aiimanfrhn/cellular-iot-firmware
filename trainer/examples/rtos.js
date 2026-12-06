/* Worked examples for the RTOS study guide; see examples.js for the format. */
export default [
  {
    id: 'rtos-priority-scheduler',
    title: 'A priority scheduler picking tasks tick by tick',
    explain: `At every tick the scheduler wakes any task whose delay has expired, then runs the <b>highest-priority ready</b> task. <code>logger</code> never blocks, so it only gets the CPU when both higher tasks are blocked. If <code>sensor</code> spun in a loop instead of blocking, <code>radio</code> and <code>logger</code> would never run at all: that is why tasks must block, not poll.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <stddef.h>
#include <inttypes.h>

enum state { READY, BLOCKED };

struct task {
    const char *name;
    int prio;            /* higher number = more urgent */
    enum state st;
    uint32_t wake_tick;  /* when a BLOCKED task becomes READY again */
    uint32_t delay;      /* ticks it blocks for after each run (0 = never blocks) */
};

static struct task tasks[] = {
    { "sensor", 3, READY, 0, 5 },
    { "radio",  2, READY, 0, 3 },
    { "logger", 1, READY, 0, 0 },   /* lowest: runs only when nothing else is ready */
};
#define NTASKS (sizeof tasks / sizeof tasks[0])

/* Preemptive priority scheduling: the highest-priority READY task runs. */
static struct task *pick(void) {
    struct task *best = NULL;
    for (size_t i = 0; i < NTASKS; i++)
        if (tasks[i].st == READY && (best == NULL || tasks[i].prio > best->prio))
            best = &tasks[i];
    return best;
}

int main(void) {
    for (uint32_t tick = 0; tick < 10; tick++) {
        /* Tick interrupt: move tasks whose delay has expired back to READY. */
        for (size_t i = 0; i < NTASKS; i++)
            if (tasks[i].st == BLOCKED && tasks[i].wake_tick == tick)
                tasks[i].st = READY;

        struct task *t = pick();
        if (t == NULL) { printf("tick %" PRIu32 ": idle\n", tick); continue; }
        printf("tick %" PRIu32 ": %s\n", tick, t->name);
        if (t->delay) {                      /* like vTaskDelay(delay) */
            t->st = BLOCKED;
            t->wake_tick = tick + t->delay;
        }
    }
    return 0;
}
`,
    prints: 'tick 0: sensor\ntick 1: radio\ntick 2: logger\ntick 3: logger\ntick 4: radio\ntick 5: sensor\ntick 6: logger\ntick 7: radio\ntick 8: logger\ntick 9: logger\n',
  },
  {
    id: 'rtos-delay-drift',
    title: 'vTaskDelay drifts, vTaskDelayUntil does not',
    explain: `<code>vTaskDelay(10)</code> waits 10 ticks <b>from now</b>, so every cycle's work time is added to the period and the start times drift. <code>vTaskDelayUntil(&amp;last_wake, 10)</code> advances a fixed reference by exactly 10 ticks, so the task starts at 0, 10, 20, ... however long the work took (as long as it fits in the period). Use it whenever a question says "exactly every N ms".`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <inttypes.h>

#define PERIOD 10u
static const uint32_t work[] = { 3, 1, 4, 2, 5 };   /* ticks of work each cycle */
#define CYCLES (sizeof work / sizeof work[0])

/* Simulated vTaskDelay: block for 'ticks' counted from the current time. */
static void delay(uint32_t *now, uint32_t ticks) { *now += ticks; }

/* Simulated vTaskDelayUntil: block until last_wake + period, then update it. */
static void delay_until(uint32_t *now, uint32_t *last_wake, uint32_t period) {
    *last_wake += period;
    if (*now < *last_wake) *now = *last_wake;
}

int main(void) {
    uint32_t now = 0;
    printf("vTaskDelay      starts:");
    for (unsigned i = 0; i < CYCLES; i++) {
        printf(" %3" PRIu32, now);
        now += work[i];                 /* read(); process(); */
        delay(&now, PERIOD);
    }

    uint32_t last_wake = 0;
    now = 0;
    printf("\nvTaskDelayUntil starts:");
    for (unsigned i = 0; i < CYCLES; i++) {
        printf(" %3" PRIu32, now);
        now += work[i];
        delay_until(&now, &last_wake, PERIOD);
    }
    printf("\n");
    return 0;
}
`,
    prints: 'vTaskDelay      starts:   0  13  24  38  50\nvTaskDelayUntil starts:   0  10  20  30  40\n',
  },
  {
    id: 'rtos-priority-inversion',
    title: 'Priority inversion, with and without inheritance',
    explain: `Three tasks: <b>L</b> (low) holds a mutex for 3 ticks, <b>H</b> (high) arrives at tick 1 and needs it, <b>M</b> (medium) arrives at tick 2 with 4 ticks of work. Without inheritance M preempts L, so H waits for M even though M has nothing to do with the mutex. With inheritance L runs at H's priority while H waits, releases the mutex quickly and H finishes at tick 3 instead of 7. Tell this three-task story in an interview, then name the fix.`,
    code: String.raw`#include <stdio.h>

/* Priorities: H = 3, M = 2, L = 1. One CPU, one tick per step. */
static void run(int inherit) {
    int l_left = 3;    /* L holds the mutex from tick 0 until this reaches 0 */
    int m_left = 4;    /* M arrives at tick 2: pure CPU work, no mutex */
    int h_left = 1;    /* H arrives at tick 1 and needs the mutex */
    int h_done = -1;
    char line[9];

    for (int tick = 0; tick < 8; tick++) {
        int mutex_taken = l_left > 0;
        int h_wants = tick >= 1 && h_left > 0;
        int h_ready = h_wants && !mutex_taken;    /* blocked while L holds it */
        int m_ready = tick >= 2 && m_left > 0;
        /* Priority inheritance: the holder runs at the waiter's priority. */
        int l_prio = (inherit && h_wants && mutex_taken) ? 3 : 1;
        char who = '.';

        if (h_ready) {
            who = 'H';
            if (--h_left == 0) h_done = tick;
        } else if (m_ready && (l_left == 0 || l_prio < 2)) {
            who = 'M';
            m_left--;
        } else if (l_left > 0) {
            who = 'L';
            l_left--;                  /* reaching 0 releases the mutex */
        }
        line[tick] = who;
    }
    line[8] = '\0';
    printf("%-17s %s  H done at tick %d\n",
           inherit ? "with inheritance" : "no inheritance", line, h_done);
}

int main(void) {
    printf("%-17s %s\n", "tick", "01234567");
    run(0);
    run(1);
    return 0;
}
`,
    prints: 'tick              01234567\nno inheritance    LLMMMMLH  H done at tick 7\nwith inheritance  LLLHMMMM  H done at tick 3\n',
  },
  {
    id: 'rtos-queue',
    title: 'A queue between a bursty producer and a consumer',
    explain: `The queue <b>copies</b> each value in, so the producer can reuse its local variable at once, and it keeps the readings in order. It absorbs the burst at tick 0 up to its length; the fifth send fails, just as <code>xQueueSend</code> with a zero timeout returns <code>errQUEUE_FULL</code>. When the queue is empty the consumer blocks instead of spinning. A single global variable gives you none of this: no ordering, no buffering, no blocking and a race on every access.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

#define QLEN 4u

struct queue {
    int16_t items[QLEN];
    unsigned head, tail, count;
};

/* Like xQueueSend(q, &v, 0): copy the item in, or fail at once if full. */
static int q_send(struct queue *q, int16_t v) {
    if (q->count == QLEN) return 0;
    q->items[q->tail] = v;
    q->tail = (q->tail + 1) % QLEN;
    q->count++;
    return 1;
}

/* Like xQueueReceive: copy the oldest item out. A real task would block here. */
static int q_receive(struct queue *q, int16_t *out) {
    if (q->count == 0) return 0;
    *out = q->items[q->head];
    q->head = (q->head + 1) % QLEN;
    q->count--;
    return 1;
}

int main(void) {
    struct queue q = { {0}, 0, 0, 0 };
    for (int tick = 0; tick < 6; tick++) {
        printf("tick %d:", tick);
        if (tick == 0)                     /* a burst of five samples */
            for (int i = 0; i < 5; i++) {
                int16_t sample = (int16_t)(100 + i);  /* local, reused each time */
                if (!q_send(&q, sample)) printf(" dropped %d (full),", sample);
            }
        if (tick == 3) q_send(&q, 200);

        int16_t v;                         /* consumer task: one item per tick */
        if (q_receive(&q, &v)) printf(" got %d, %u left\n", v, q.count);
        else printf(" queue empty, consumer blocks\n");
    }
    return 0;
}
`,
    prints: 'tick 0: dropped 104 (full), got 100, 3 left\ntick 1: got 101, 2 left\ntick 2: got 102, 1 left\ntick 3: got 103, 1 left\ntick 4: got 200, 0 left\ntick 5: queue empty, consumer blocks\n',
  },
];
