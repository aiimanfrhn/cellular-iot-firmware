/*
 * ringbuf.h - single-producer, single-consumer byte ring buffer.
 *
 * Intended use: the UART receive interrupt is the only producer
 * (ringbuf_put) and the main loop or modem task is the only consumer
 * (ringbuf_get / ringbuf_read). No locks are needed because:
 *
 *   - head is written only by the producer and tail only by the consumer;
 *   - both are free-running 32-bit counters, read and written in one aligned
 *     access (atomic on Cortex-M), and the slot is masked with size - 1;
 *   - the data byte is stored before head is advanced, and both accesses are
 *     volatile, so the compiler cannot reorder them.
 *
 * On a core with a cache or out-of-order memory system (Cortex-M7, or any
 * multi-core part) a data memory barrier is also needed between the store
 * and the head update; see the note in ringbuf.c.
 *
 * Because head and tail run freely, head - tail is always the fill level and
 * all `size` slots are usable (no "one empty slot" rule). size must be a
 * power of two so that wrap-around is a mask, not a division.
 *
 * When the buffer is full the new byte is dropped and `overflows` is
 * incremented. Dropping the newest byte keeps the consumer's view
 * consistent; the overflow count tells you the line that follows is damaged.
 */
#ifndef RINGBUF_H
#define RINGBUF_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct ringbuf {
    volatile uint8_t *buf;
    uint32_t mask;               /* size - 1 */
    volatile uint32_t head;      /* producer only: total bytes written */
    volatile uint32_t tail;      /* consumer only: total bytes read    */
    volatile uint32_t overflows; /* producer only: bytes dropped       */
} ringbuf_t;

/* Use caller-provided storage. Returns false (and leaves rb unusable) if
 * storage is NULL or size is not a power of two between 2 and 2^31. */
bool ringbuf_init(ringbuf_t *rb, uint8_t *storage, uint32_t size);

/* Producer side (ISR). Returns false and counts an overflow when full. */
bool ringbuf_put(ringbuf_t *rb, uint8_t byte);

/* Consumer side. ringbuf_get returns false when empty. ringbuf_read copies
 * up to max bytes and returns how many it copied. */
bool ringbuf_get(ringbuf_t *rb, uint8_t *byte);
size_t ringbuf_read(ringbuf_t *rb, uint8_t *dst, size_t max);

/* Either side may read these; the answer can be stale by the time it is
 * used, but never invalid. */
uint32_t ringbuf_count(const ringbuf_t *rb);
uint32_t ringbuf_capacity(const ringbuf_t *rb);
uint32_t ringbuf_overflows(const ringbuf_t *rb);

#endif /* RINGBUF_H */
