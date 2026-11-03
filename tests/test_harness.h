/*
 * test_harness.h - a minimal unit test harness, no dependencies.
 *
 * A test is a void function. CHECK* macros record a failure with file and
 * line and carry on, so one run reports every broken check. RUN_TEST prints
 * one line per test. test_main.c owns the counters and returns non-zero if
 * anything failed.
 */
#ifndef TEST_HARNESS_H
#define TEST_HARNESS_H

#include <stdio.h>
#include <string.h>

extern int th_checks;        /* checks evaluated */
extern int th_failures;      /* checks failed */
extern int th_test_failures; /* failures inside the current test */

#define CHECK(cond)                                                              \
    do {                                                                         \
        th_checks++;                                                             \
        if (!(cond)) {                                                           \
            th_failures++;                                                       \
            th_test_failures++;                                                  \
            printf("    %s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #cond);  \
        }                                                                        \
    } while (0)

#define CHECK_EQ(actual, expected)                                               \
    do {                                                                         \
        long long th_a = (long long)(actual);                                    \
        long long th_e = (long long)(expected);                                  \
        th_checks++;                                                             \
        if (th_a != th_e) {                                                      \
            th_failures++;                                                       \
            th_test_failures++;                                                  \
            printf("    %s:%d: %s == %lld, expected %s == %lld\n", __FILE__,     \
                   __LINE__, #actual, th_a, #expected, th_e);                    \
        }                                                                        \
    } while (0)

#define CHECK_STR(actual, expected)                                              \
    do {                                                                         \
        const char *th_a = (actual);                                             \
        const char *th_e = (expected);                                           \
        th_checks++;                                                             \
        if (strcmp(th_a, th_e) != 0) {                                           \
            th_failures++;                                                       \
            th_test_failures++;                                                  \
            printf("    %s:%d: %s == \"%s\", expected \"%s\"\n", __FILE__,       \
                   __LINE__, #actual, th_a, th_e);                               \
        }                                                                        \
    } while (0)

void th_run(const char *name, void (*fn)(void));
#define RUN_TEST(fn) th_run(#fn, fn)

/* One entry point per test file, called from test_main.c. */
void run_ringbuf_tests(void);
void run_at_tests(void);
void run_modem_tests(void);
void run_telemetry_tests(void);

#endif /* TEST_HARNESS_H */
