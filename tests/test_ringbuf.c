/* test_ringbuf.c - ring buffer: init rules, FIFO order, wrap, overflow. */
#include "ringbuf.h"
#include "test_harness.h"

static void test_init_rejects_bad_sizes(void)
{
    ringbuf_t rb;
    uint8_t storage[16];

    CHECK(!ringbuf_init(&rb, storage, 0u));
    CHECK(!ringbuf_init(&rb, storage, 1u));
    CHECK(!ringbuf_init(&rb, storage, 12u)); /* not a power of two */
    CHECK(!ringbuf_init(&rb, NULL, 16u));
    CHECK_EQ(ringbuf_capacity(&rb), 0);
    CHECK(ringbuf_init(&rb, storage, 16u));
    CHECK_EQ(ringbuf_capacity(&rb), 16);
    CHECK_EQ(ringbuf_count(&rb), 0);
}

static void test_fifo_order_and_empty(void)
{
    ringbuf_t rb;
    uint8_t storage[8];
    uint8_t b = 0u;

    ringbuf_init(&rb, storage, sizeof storage);
    CHECK(!ringbuf_get(&rb, &b)); /* empty */
    CHECK(ringbuf_put(&rb, 'a'));
    CHECK(ringbuf_put(&rb, 'b'));
    CHECK(ringbuf_put(&rb, 'c'));
    CHECK_EQ(ringbuf_count(&rb), 3);
    CHECK(ringbuf_get(&rb, &b));
    CHECK_EQ(b, 'a');
    CHECK(ringbuf_get(&rb, &b));
    CHECK_EQ(b, 'b');
    CHECK(ringbuf_get(&rb, &b));
    CHECK_EQ(b, 'c');
    CHECK(!ringbuf_get(&rb, &b));
}

static void test_all_slots_usable_then_overflow_counted(void)
{
    ringbuf_t rb;
    uint8_t storage[4];
    uint8_t out[8];
    unsigned i;

    ringbuf_init(&rb, storage, sizeof storage);
    for (i = 0u; i < 4u; i++) {
        CHECK(ringbuf_put(&rb, (uint8_t)i));
    }
    CHECK_EQ(ringbuf_count(&rb), 4); /* full: no wasted slot */
    CHECK(!ringbuf_put(&rb, 99u));
    CHECK(!ringbuf_put(&rb, 100u));
    CHECK_EQ(ringbuf_overflows(&rb), 2);
    /* the oldest data survives; the dropped bytes are the new ones */
    CHECK_EQ(ringbuf_read(&rb, out, sizeof out), 4);
    CHECK_EQ(out[0], 0);
    CHECK_EQ(out[3], 3);
    CHECK(ringbuf_put(&rb, 7u)); /* space again after reading */
}

static void test_wraps_many_times(void)
{
    ringbuf_t rb;
    uint8_t storage[8];
    uint8_t b = 0u;
    unsigned i;
    int errors = 0;

    ringbuf_init(&rb, storage, sizeof storage);
    /* 3 in, 3 out, repeatedly: indices pass the end of storage many times */
    for (i = 0u; i < 1000u; i++) {
        unsigned k;
        for (k = 0u; k < 3u; k++) {
            if (!ringbuf_put(&rb, (uint8_t)(i * 3u + k))) errors++;
        }
        for (k = 0u; k < 3u; k++) {
            if (!ringbuf_get(&rb, &b) || b != (uint8_t)(i * 3u + k)) errors++;
        }
    }
    CHECK_EQ(errors, 0);
    CHECK_EQ(ringbuf_count(&rb), 0);
    CHECK_EQ(ringbuf_overflows(&rb), 0);
}

static void test_counter_wrap_around_2_pow_32(void)
{
    ringbuf_t rb;
    uint8_t storage[4];
    uint8_t b = 0u;

    ringbuf_init(&rb, storage, sizeof storage);
    /* Start the free-running indices just below UINT32_MAX. */
    rb.head = 0xFFFFFFFEu;
    rb.tail = 0xFFFFFFFEu;
    CHECK(ringbuf_put(&rb, 1u));
    CHECK(ringbuf_put(&rb, 2u));
    CHECK(ringbuf_put(&rb, 3u)); /* head wraps to 1 */
    CHECK_EQ(ringbuf_count(&rb), 3);
    CHECK(ringbuf_put(&rb, 4u));
    CHECK(!ringbuf_put(&rb, 5u)); /* full detected across the wrap */
    CHECK(ringbuf_get(&rb, &b));
    CHECK_EQ(b, 1);
    CHECK(ringbuf_get(&rb, &b));
    CHECK(ringbuf_get(&rb, &b));
    CHECK(ringbuf_get(&rb, &b));
    CHECK_EQ(b, 4);
    CHECK_EQ(ringbuf_count(&rb), 0);
}

void run_ringbuf_tests(void)
{
    RUN_TEST(test_init_rejects_bad_sizes);
    RUN_TEST(test_fifo_order_and_empty);
    RUN_TEST(test_all_slots_usable_then_overflow_counted);
    RUN_TEST(test_wraps_many_times);
    RUN_TEST(test_counter_wrap_around_2_pow_32);
}
