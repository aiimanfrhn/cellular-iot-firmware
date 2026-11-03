/* test_main.c - runs every suite and reports a summary. */
#include "test_harness.h"

int th_checks;
int th_failures;
int th_test_failures;

static int tests_run;
static int tests_failed;

void th_run(const char *name, void (*fn)(void))
{
    th_test_failures = 0;
    fn();
    tests_run++;
    if (th_test_failures != 0) {
        tests_failed++;
        printf("FAIL %s\n", name);
    } else {
        printf("ok   %s\n", name);
    }
}

int main(void)
{
    run_ringbuf_tests();
    run_at_tests();
    run_telemetry_tests();
    run_modem_tests();
    printf("\n%d tests, %d checks: %d tests failed, %d checks failed\n", tests_run, th_checks,
           tests_failed, th_failures);
    return th_failures == 0 ? 0 : 1;
}
