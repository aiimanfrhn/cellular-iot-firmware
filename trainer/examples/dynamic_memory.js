/* Worked examples for the "Memory management" study guide. See examples.js. */
export default [
  {
    id: 'dyn-storage-duration',
    title: 'Automatic, static and allocated lifetimes',
    explain: `The ordinary local starts again at 0 on every call, while the <code>static</code> local keeps
counting: same scope, different lifetime. Returning a pointer to a static buffer is safe because it
lives for the whole program; returning a pointer to an ordinary local would dangle (clang refuses to
build it). The heap string lives until someone calls <code>free</code>, so its comment states the
ownership rule.`,
    code: `#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void counter(void)
{
    int local = 0;           /* automatic: created afresh on each call */
    static int calls = 0;    /* static: one object for the whole program */
    local++;
    calls++;
    printf("call %d: local=%d\\n", calls, local);
}

/* Safe: the buffer has static storage duration. (Returning the address
   of a plain local array instead would leave the caller a dangling pointer.) */
static const char *name_static(void)
{
    static char buf[16];
    strcpy(buf, "static");
    return buf;
}

/* Returns a heap string: the caller owns it and must free it. */
static char *name_heap(void)
{
    char *p = malloc(5);
    if (p != NULL)
        memcpy(p, "heap", 5);
    return p;
}

int main(void)
{
    for (int i = 0; i < 3; i++)
        counter();

    printf("%s buffer lives for the whole program\\n", name_static());

    char *h = name_heap();
    if (h == NULL)
        return 0;
    printf("%s string lives until free()\\n", h);
    free(h);
    h = NULL;                /* a second free(h) is now harmless */
    return 0;
}
`,
    prints: `call 1: local=1
call 2: local=1
call 3: local=1
static buffer lives for the whole program
heap string lives until free()
`,
  },
  {
    id: 'dyn-realloc-temp-pointer',
    title: 'Why realloc needs a temporary pointer',
    explain: `<code>test_realloc</code> fails any request over 64 bytes, so the vector's fourth growth
fails on purpose. Because the result went into <code>tmp</code>, <code>v.data</code> still points at the
old block and all 16 values survive. With <code>v.data = realloc(v.data, n)</code> the NULL would overwrite
the only pointer to the block: the data is lost and the block leaks. Note the overflow check before
<code>ncap * sizeof *v-&gt;data</code>.`,
    code: `#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

/* Test hook: pretend the heap cannot supply more than 64 bytes. */
static void *test_realloc(void *p, size_t n)
{
    return (n > 64) ? NULL : realloc(p, n);
}

struct vec { int *data; size_t len, cap; };

static int vec_push(struct vec *v, int x)
{
    if (v->len == v->cap) {
        size_t ncap = v->cap ? v->cap * 2 : 4;
        if (ncap > SIZE_MAX / sizeof *v->data)
            return -1;                       /* size would overflow */
        void *tmp = test_realloc(v->data, ncap * sizeof *v->data);
        if (tmp == NULL)
            return -1;                       /* v->data is still valid */
        v->data = tmp;
        v->cap = ncap;
        printf("grew to %zu ints\\n", ncap);
    }
    v->data[v->len++] = x;
    return 0;
}

int main(void)
{
    struct vec v = { NULL, 0, 0 };
    for (int i = 1; i <= 20; i++) {
        if (vec_push(&v, i) != 0) {
            printf("push %d failed; old block intact: len=%zu, last=%d\\n",
                   i, v.len, v.data[v.len - 1]);
            break;
        }
    }
    free(v.data);                            /* we still own it, so free it */
    return 0;
}
`,
    prints: `grew to 4 ints
grew to 8 ints
grew to 16 ints
push 17 failed; old block intact: len=16, last=16
`,
  },
  {
    id: 'dyn-goto-cleanup',
    title: 'One cleanup path for every error exit',
    explain: `<code>load_config</code> takes three blocks, and the test hook makes the first, second or
third allocation fail in turn. Every exit goes through the <code>out:</code> label, which frees whatever
was taken (<code>free(NULL)</code> is a no-op), so the live-block count is back to zero in every case.
Early <code>return</code>s on each failure are where leaks usually hide; this is the Linux kernel style.`,
    code: `#include <stdio.h>
#include <stdlib.h>

static int live;       /* blocks currently allocated */
static int fail_at;    /* make the Nth allocation fail (0 = never) */
static int nth;

static void *xmalloc(size_t n)
{
    if (++nth == fail_at)
        return NULL;
    void *p = malloc(n);
    if (p != NULL)
        live++;
    return p;
}

static void xfree(void *p)
{
    if (p != NULL)
        live--;
    free(p);
}

static int load_config(void)
{
    int rc = -1;
    char *text = NULL, *tokens = NULL, *scratch = NULL;

    text = xmalloc(64);
    if (text == NULL) goto out;
    tokens = xmalloc(32);
    if (tokens == NULL) goto out;
    scratch = xmalloc(16);
    if (scratch == NULL) goto out;
    /* ... parse ... */
    rc = 0;
out:
    xfree(scratch);    /* reverse order; NULL ones are skipped */
    xfree(tokens);
    xfree(text);
    return rc;
}

int main(void)
{
    for (fail_at = 0; fail_at <= 3; fail_at++) {
        nth = 0;
        int rc = load_config();
        printf("fail_at=%d: rc=%d, live blocks after=%d\\n", fail_at, rc, live);
    }
    return 0;
}
`,
    prints: `fail_at=0: rc=0, live blocks after=0
fail_at=1: rc=-1, live blocks after=0
fail_at=2: rc=-1, live blocks after=0
fail_at=3: rc=-1, live blocks after=0
`,
  },
  {
    id: 'dyn-fixed-block-pool',
    title: 'A fixed-block pool instead of malloc',
    explain: `The pool is a static array of equal-sized blocks, and free blocks are chained through their
own storage (the <code>union</code>), so the free list costs no extra RAM. Allocate and free just pop and
push the list head: O(1), deterministic, and immune to fragmentation. When the pool is empty it
returns NULL at once, which firmware can plan for at design time.`,
    code: `#include <stddef.h>
#include <stdio.h>

#define BLOCK_SIZE 32
#define NUM_BLOCKS 4

/* A free block stores the link to the next free block in its own bytes. */
union block {
    union block *next;
    unsigned char data[BLOCK_SIZE];
};

static union block pool[NUM_BLOCKS];
static union block *free_list;

static void pool_init(void)
{
    for (int i = 0; i < NUM_BLOCKS; i++)
        pool[i].next = (i + 1 < NUM_BLOCKS) ? &pool[i + 1] : NULL;
    free_list = &pool[0];
}

static void *pool_alloc(void)           /* O(1): pop the head */
{
    union block *b = free_list;
    if (b != NULL)
        free_list = b->next;
    return b;
}

static void pool_free(void *p)          /* O(1): push back on the head */
{
    union block *b = p;
    b->next = free_list;
    free_list = b;
}

static int index_of(void *p) { return (int)((union block *)p - pool); }

int main(void)
{
    pool_init();
    void *a = pool_alloc(), *b = pool_alloc(), *c = pool_alloc(), *d = pool_alloc();
    printf("got blocks %d %d %d %d\\n", index_of(a), index_of(b), index_of(c), index_of(d));
    printf("fifth alloc: %s\\n", pool_alloc() == NULL ? "NULL (pool empty)" : "a block");

    pool_free(b);
    void *e = pool_alloc();
    printf("freed block 1, next alloc gets block %d\\n", index_of(e));
    return 0;
}
`,
    prints: `got blocks 0 1 2 3
fifth alloc: NULL (pool empty)
freed block 1, next alloc gets block 1
`,
  },
];
