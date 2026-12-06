/* Worked examples for the "Pointers and arrays" study guide. See examples.js. */
export default [
  {
    id: 'ptr-swap-and-out-param',
    title: 'Pass by value, swap, and output parameters',
    explain: `<code>swap_copy</code> gets copies of <code>x</code> and <code>y</code>, so the caller sees no
change; <code>swap</code> gets their addresses and writes through them. <code>parse_u32</code> uses the
same idea for an <b>output parameter</b>: it returns a status and writes the value through
<code>out</code> only on success, so a failed parse leaves the caller's variable untouched. The input is
<code>const char *</code> because the function only reads it.`,
    code: `#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>

static void swap_copy(int a, int b)   /* gets copies: changes are lost */
{
    int t = a;
    a = b;
    b = t;
    (void)a; (void)b;
}

static void swap(int *a, int *b)      /* gets addresses: writes through them */
{
    int t = *a;
    *a = *b;
    *b = t;
}

/* Returns 0 and writes *out on success; returns -1 and leaves *out alone. */
static int parse_u32(const char *s, uint32_t *out)
{
    uint32_t v = 0;
    if (*s == '\\0')
        return -1;
    for (; *s != '\\0'; s++) {
        if (*s < '0' || *s > '9')
            return -1;
        uint32_t d = (uint32_t)(*s - '0');
        if (v > (UINT32_MAX - d) / 10u)
            return -1;                    /* v * 10 + d would not fit */
        v = v * 10u + d;
    }
    *out = v;
    return 0;
}

int main(void)
{
    int x = 1, y = 2;
    swap_copy(x, y);
    printf("after swap_copy: x=%d y=%d\\n", x, y);
    swap(&x, &y);
    printf("after swap:      x=%d y=%d\\n", x, y);

    uint32_t value = 0;
    const char *inputs[] = { "4096", "12x", "4294967296" };
    for (int i = 0; i < 3; i++) {
        int rc = parse_u32(inputs[i], &value);
        printf("parse \\"%s\\": rc=%d value=%" PRIu32 "\\n", inputs[i], rc, value);
    }
    return 0;
}
`,
    prints: `after swap_copy: x=1 y=2
after swap:      x=2 y=1
parse "4096": rc=0 value=4096
parse "12x": rc=-1 value=4096
parse "4294967296": rc=-1 value=4096
`,
  },
  {
    id: 'ptr-decay-and-arithmetic',
    title: 'Array decay, sizeof and pointer arithmetic',
    explain: `In <code>main</code>, <code>sizeof a</code> is the whole array (32 bytes), but once the array is
passed to a function it is only a pointer (4 bytes on this 32-bit target), so the callee cannot know
the length. <code>p + 3</code> moves by three <i>elements</i> (12 bytes), and subtracting pointers counts
elements. The loop stops at the one-past-the-end pointer, which may be compared but never
dereferenced.`,
    code: `#include <inttypes.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

/* Writing the parameter as const uint32_t a[8] means exactly the same:
   it is a pointer, and the 8 is ignored. */
static size_t size_in_callee(const uint32_t *a)
{
    return sizeof a;                  /* size of a pointer, not of the array */
}

int main(void)
{
    uint32_t a[8] = { 10, 20, 30, 40, 50, 60, 70, 80 };
    uint32_t *p = a;                  /* a decays to &a[0] */
    printf("sizeof a = %zu, sizeof p = %zu\\n", sizeof a, sizeof p);
    printf("sizeof inside callee = %zu\\n", size_in_callee(a));

    uint32_t *q = p + 3;              /* moves 3 * sizeof(uint32_t) bytes */
    printf("a[3] = %" PRIu32 ", *(a + 3) = %" PRIu32 ", *q = %" PRIu32 "\\n",
           a[3], *(a + 3), *q);
    printf("q - p = %td elements, %td bytes\\n", q - p, (char *)q - (char *)p);

    const uint32_t *end = a + 8;      /* one past the end: compare only */
    uint32_t total = 0;
    for (const uint32_t *it = a; it < end; it++)
        total += *it;
    printf("elements = %zu, total = %" PRIu32 "\\n", sizeof a / sizeof a[0], total);

    char s[] = "hi";                  /* writable 3-byte array */
    const char *t = "hi";             /* pointer to a read-only literal */
    printf("sizeof s = %zu, sizeof t = %zu\\n", sizeof s, sizeof t);
    return 0;
}
`,
    prints: `sizeof a = 32, sizeof p = 4
sizeof inside callee = 4
a[3] = 40, *(a + 3) = 40, *q = 40
q - p = 3 elements, 12 bytes
elements = 8, total = 360
sizeof s = 3, sizeof t = 4
`,
  },
  {
    id: 'ptr-pointer-to-pointer-delete',
    title: 'Deleting from a linked list with a pointer to a pointer',
    explain: `<code>link</code> points at the pointer that leads to the current node: first the caller's
<code>head</code>, then each node's <code>next</code> field. Unlinking is just <code>*link =
(*link)-&gt;next</code>, so removing the head, a middle node or the tail is the same code with no
special case. Interviewers like this because it shows you can reason about <code>T **</code>, the same
trick a function uses to change the caller's pointer.`,
    code: `#include <stddef.h>
#include <stdio.h>

struct node {
    int id;
    struct node *next;
};

/* *link is either head or some node's next field: rewrite whichever one
   points at the node to remove. No special case for the head. */
static void remove_id(struct node **head, int id)
{
    for (struct node **link = head; *link != NULL; link = &(*link)->next) {
        if ((*link)->id == id) {
            *link = (*link)->next;
            return;
        }
    }
}

static void print_list(const char *label, const struct node *n)
{
    printf("%-10s", label);
    for (; n != NULL; n = n->next)
        printf(" %d", n->id);
    printf("\\n");
}

int main(void)
{
    struct node nodes[4];             /* static storage keeps the demo simple */
    for (int i = 0; i < 4; i++) {
        nodes[i].id = i + 1;
        nodes[i].next = (i < 3) ? &nodes[i + 1] : NULL;
    }
    struct node *head = &nodes[0];

    print_list("start:", head);
    remove_id(&head, 1);  print_list("remove 1:", head);   /* the head */
    remove_id(&head, 3);  print_list("remove 3:", head);   /* the middle */
    remove_id(&head, 4);  print_list("remove 4:", head);   /* the tail */
    remove_id(&head, 9);  print_list("remove 9:", head);   /* not there */
    return 0;
}
`,
    prints: `start:     1 2 3 4
remove 1:  2 3 4
remove 3:  2 4
remove 4:  2
remove 9:  2
`,
  },
  {
    id: 'ptr-function-table',
    title: 'Dispatching events through a function pointer table',
    explain: `The <code>handler_t</code> typedef makes the table readable; without it the declaration is
<code>void (*table[3])(int)</code>. <code>dispatch</code> checks the index before calling through the
table, because calling through an out-of-range entry jumps to a garbage address. This is the shape of
interrupt vector tables, state machines and driver operation tables.`,
    code: `#include <stdio.h>

enum { EV_PRESS, EV_RELEASE, EV_TIMEOUT, EV_COUNT };

typedef void (*handler_t)(int event);  /* pointer to a function taking int */

static int presses;

static void on_press(int e)   { presses++; printf("event %d: press, total %d\\n", e, presses); }
static void on_release(int e) { printf("event %d: release\\n", e); }
static void on_timeout(int e) { printf("event %d: timeout, reset\\n", e); presses = 0; }

/* Without the typedef: static void (*const handlers[EV_COUNT])(int) = ... */
static const handler_t handlers[EV_COUNT] = { on_press, on_release, on_timeout };

static void dispatch(int event)
{
    if (event < 0 || event >= EV_COUNT) {   /* never call through a bad index */
        printf("event %d: ignored\\n", event);
        return;
    }
    handlers[event](event);                 /* call through the table */
}

int main(void)
{
    const int events[] = { EV_PRESS, EV_RELEASE, EV_PRESS, EV_TIMEOUT, 7 };
    for (size_t i = 0; i < sizeof events / sizeof events[0]; i++)
        dispatch(events[i]);
    return 0;
}
`,
    prints: `event 0: press, total 1
event 1: release
event 0: press, total 2
event 2: timeout, reset
event 7: ignored
`,
  },
];
