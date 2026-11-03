/* ringbuf.c - see ringbuf.h for the concurrency contract. */
#include "ringbuf.h"

static bool is_power_of_two(uint32_t x)
{
    return x != 0u && (x & (x - 1u)) == 0u;
}

bool ringbuf_init(ringbuf_t *rb, uint8_t *storage, uint32_t size)
{
    if (rb == NULL) {
        return false;
    }
    rb->buf = NULL;
    rb->mask = 0u;
    rb->head = 0u;
    rb->tail = 0u;
    rb->overflows = 0u;
    if (storage == NULL || size < 2u || size > 0x80000000u || !is_power_of_two(size)) {
        return false;
    }
    rb->buf = storage;
    rb->mask = size - 1u;
    return true;
}

bool ringbuf_put(ringbuf_t *rb, uint8_t byte)
{
    uint32_t head = rb->head;
    uint32_t tail = rb->tail; /* one snapshot of the consumer's index */

    if ((uint32_t)(head - tail) > rb->mask) { /* count == size: full */
        rb->overflows = rb->overflows + 1u;
        return false;
    }
    rb->buf[head & rb->mask] = byte;
    /* On Cortex-M7 or multi-core parts, put __DMB() here so the byte is
     * visible before the new head is. Both accesses are volatile, which is
     * enough on a single in-order core such as Cortex-M0/M3/M4. */
    rb->head = head + 1u;
    return true;
}

bool ringbuf_get(ringbuf_t *rb, uint8_t *byte)
{
    uint32_t tail = rb->tail;

    if (rb->head == tail) {
        return false;
    }
    *byte = rb->buf[tail & rb->mask];
    rb->tail = tail + 1u; /* frees the slot for the producer */
    return true;
}

size_t ringbuf_read(ringbuf_t *rb, uint8_t *dst, size_t max)
{
    size_t n = 0u;

    while (n < max && ringbuf_get(rb, &dst[n])) {
        n++;
    }
    return n;
}

uint32_t ringbuf_count(const ringbuf_t *rb)
{
    return (uint32_t)(rb->head - rb->tail);
}

uint32_t ringbuf_capacity(const ringbuf_t *rb)
{
    return rb->buf == NULL ? 0u : rb->mask + 1u;
}

uint32_t ringbuf_overflows(const ringbuf_t *rb)
{
    return rb->overflows;
}
