/* test_at.c - line assembler and AT response parser. */
#include "at.h"
#include "test_harness.h"

/* Append src to dst (capacity cap), always NUL-terminated. */
static void append(char *dst, size_t cap, const char *src)
{
    size_t len = strlen(dst);

    while (*src != '\0' && len + 1u < cap) {
        dst[len++] = *src++;
    }
    dst[len] = '\0';
}

/* Feed a string and collect the resulting lines, '|'-separated, with
 * "<overlong>" / "<invalid>" markers, into out. */
static void feed(at_line_t *al, const char *bytes, size_t n, char *out, size_t out_len)
{
    size_t i;

    for (i = 0u; i < n; i++) {
        const char *piece = NULL;
        switch (at_line_feed(al, (uint8_t)bytes[i])) {
        case AT_RX_LINE:     piece = at_line_text(al); break;
        case AT_RX_OVERLONG: piece = "<overlong>"; break;
        case AT_RX_INVALID:  piece = "<invalid>"; break;
        case AT_RX_NONE:     break;
        }
        if (piece != NULL) {
            if (out[0] != '\0') append(out, out_len, "|");
            append(out, out_len, piece);
        }
    }
}

static void lines_of(const char *bytes, char *out, size_t out_len)
{
    at_line_t al;

    at_line_init(&al);
    out[0] = '\0';
    feed(&al, bytes, strlen(bytes), out, out_len);
}

static void test_line_endings(void)
{
    char out[256];

    lines_of("\r\nOK\r\n", out, sizeof out);
    CHECK_STR(out, "OK");
    lines_of("+CPIN: READY\n\nOK\n", out, sizeof out); /* LF only */
    CHECK_STR(out, "+CPIN: READY|OK");
    lines_of("AT\rOK\r", out, sizeof out); /* CR only */
    CHECK_STR(out, "AT|OK");
    lines_of("A\n\rB\r\n\r\n\r\nC\n", out, sizeof out); /* LF CR and blank lines */
    CHECK_STR(out, "A|B|C");
    lines_of("no terminator yet", out, sizeof out);
    CHECK_STR(out, "");
}

static void test_line_split_across_chunks(void)
{
    const char *stream = "\r\n+CEREG: 0,1\r\n\r\nOK\r\n";
    size_t len = strlen(stream);
    size_t split;

    /* Every possible split point into two chunks gives the same lines. */
    for (split = 0u; split <= len; split++) {
        at_line_t al;
        char out[128] = "";
        at_line_init(&al);
        feed(&al, stream, split, out, sizeof out);
        feed(&al, stream + split, len - split, out, sizeof out);
        CHECK_STR(out, "+CEREG: 0,1|OK");
    }
}

static void test_overlong_line_dropped_and_resyncs(void)
{
    char input[AT_LINE_MAX * 2 + 32];
    char out[512];
    size_t i;

    /* Exactly AT_LINE_MAX characters is still a line. */
    for (i = 0u; i < AT_LINE_MAX; i++) input[i] = 'x';
    input[AT_LINE_MAX] = '\n';
    input[AT_LINE_MAX + 1] = '\0';
    lines_of(input, out, sizeof out);
    CHECK_EQ(strlen(out), AT_LINE_MAX);

    /* One more is dropped, reported once, and the next line is intact. */
    for (i = 0u; i < AT_LINE_MAX * 2; i++) input[i] = 'y';
    strcpy(&input[AT_LINE_MAX * 2], "\r\nOK\r\n");
    lines_of(input, out, sizeof out);
    CHECK_STR(out, "<overlong>|OK");
}

static void test_garbage_bytes_drop_the_line(void)
{
    char out[128];
    const char noisy[] = "O\x00K\r\n\xff\xfe\r\nOK\r\n";

    {
        at_line_t al;
        at_line_init(&al);
        out[0] = '\0';
        feed(&al, noisy, sizeof noisy - 1u, out, sizeof out);
    }
    CHECK_STR(out, "<invalid>|<invalid>|OK");
}

static void test_classify_final_results(void)
{
    int cme = 0;

    CHECK_EQ(at_classify("OK", NULL), AT_KIND_OK);
    CHECK_EQ(at_classify("ERROR", NULL), AT_KIND_ERROR);
    CHECK_EQ(at_classify("NO CARRIER", NULL), AT_KIND_ERROR);
    CHECK_EQ(at_classify("+CME ERROR: 10", &cme), AT_KIND_CME_ERROR);
    CHECK_EQ(cme, 10);
    CHECK_EQ(at_classify("+CME ERROR:14", &cme), AT_KIND_CME_ERROR);
    CHECK_EQ(cme, 14);
    CHECK_EQ(at_classify("+CME ERROR: SIM not inserted", &cme), AT_KIND_CME_ERROR);
    CHECK_EQ(cme, -1); /* verbose (AT+CMEE=2) text: no number */
    CHECK_EQ(at_classify("+CMS ERROR: 500", &cme), AT_KIND_CME_ERROR);
    CHECK(at_kind_is_final(AT_KIND_CME_ERROR));
    CHECK(!at_kind_is_final(AT_KIND_PREFIXED));
    /* near misses are not final result codes */
    CHECK_EQ(at_classify("OK ", NULL), AT_KIND_OTHER);
    CHECK_EQ(at_classify("OKAY", NULL), AT_KIND_OTHER);
    CHECK_EQ(at_classify("ERRO", NULL), AT_KIND_OTHER);
}

static void test_classify_other_lines(void)
{
    CHECK_EQ(at_classify("AT+CPIN?", NULL), AT_KIND_ECHO);
    CHECK_EQ(at_classify("at", NULL), AT_KIND_ECHO);
    CHECK_EQ(at_classify("+CEREG: 1", NULL), AT_KIND_PREFIXED);
    CHECK_EQ(at_classify("+CPIN: READY", NULL), AT_KIND_PREFIXED);
    CHECK_EQ(at_classify("+NOCOLON", NULL), AT_KIND_OTHER);
    CHECK_EQ(at_classify("RDY", NULL), AT_KIND_OTHER);
    CHECK_EQ(at_classify("", NULL), AT_KIND_OTHER);
}

static void test_param_int(void)
{
    int32_t v = 0;

    CHECK(at_param_int("+CEREG: 2,5,\"1A2B\",\"01A2D3F4\",7", 0u, &v));
    CHECK_EQ(v, 2);
    CHECK(at_param_int("+CEREG: 2,5,\"1A2B\",\"01A2D3F4\",7", 1u, &v));
    CHECK_EQ(v, 5);
    CHECK(at_param_int("+CEREG: 2,5,\"1A2B\",\"01A2D3F4\",7", 4u, &v));
    CHECK_EQ(v, 7);
    CHECK(!at_param_int("+CEREG: 2,5,\"1A2B\",\"01A2D3F4\",7", 2u, &v)); /* quoted */
    CHECK(!at_param_int("+CEREG: 2,5", 2u, &v));                         /* missing */
    CHECK(at_param_int("+X: \"a,b\",9", 1u, &v));                        /* comma in quotes */
    CHECK_EQ(v, 9);
    CHECK(!at_param_int("+X: \"unterminated,9", 1u, &v));
    CHECK(!at_param_int("+X: 1,,3", 1u, &v)); /* empty */
    CHECK(!at_param_int("+X: 12a", 0u, &v));
    CHECK(!at_param_int("no colon", 0u, &v));
    CHECK(at_param_int("+X: -2147483648", 0u, &v));
    CHECK_EQ(v, -2147483647 - 1);
    CHECK(!at_param_int("+X: 2147483648", 0u, &v));
    CHECK(!at_param_int("+X: 99999999999999999999999", 0u, &v));
}

static void test_parse_registration(void)
{
    int32_t stat = -1;

    /* read responses: +CEREG: <n>,<stat>[,...] */
    CHECK(at_parse_reg("+CEREG: 0,1", true, &stat));
    CHECK_EQ(stat, AT_REG_HOME);
    CHECK(at_parse_reg("+CEREG: 2,5,\"1A2B\",\"01A2D3F4\",9", true, &stat));
    CHECK_EQ(stat, AT_REG_ROAMING);
    CHECK(at_parse_reg("+CREG: 1,2", true, &stat));
    CHECK_EQ(stat, AT_REG_SEARCHING);
    CHECK(at_parse_reg("+CEREG: 1,3", true, &stat));
    CHECK_EQ(stat, AT_REG_DENIED);
    /* URCs: +CEREG: <stat>[,...] */
    CHECK(at_parse_reg("+CEREG: 1", false, &stat));
    CHECK_EQ(stat, AT_REG_HOME);
    CHECK(at_parse_reg("+CEREG: 0", false, &stat));
    CHECK_EQ(stat, AT_REG_NOT_SEARCHING);
    CHECK(at_parse_reg("+CEREG: 5,\"1A2B\",\"01A2D3F4\",9", false, &stat));
    CHECK_EQ(stat, AT_REG_ROAMING);
    /* malformed */
    CHECK(!at_parse_reg("+CEREG: 1", true, &stat));  /* URC is not a read response */
    CHECK(!at_parse_reg("+CEREG: 0,11", true, &stat)); /* stat out of range */
    CHECK(!at_parse_reg("+CEREG: 9,1", true, &stat));  /* n out of range */
    CHECK(!at_parse_reg("+CEREG:", false, &stat));
    CHECK(!at_parse_reg("+CPIN: READY", false, &stat));
    CHECK(at_reg_is_registered(AT_REG_HOME));
    CHECK(at_reg_is_registered(AT_REG_ROAMING));
    CHECK(!at_reg_is_registered(AT_REG_SEARCHING));
    CHECK(!at_reg_is_registered(AT_REG_DENIED));
    CHECK(!at_reg_is_registered(8)); /* emergency bearer services only */
}

void run_at_tests(void)
{
    RUN_TEST(test_line_endings);
    RUN_TEST(test_line_split_across_chunks);
    RUN_TEST(test_overlong_line_dropped_and_resyncs);
    RUN_TEST(test_garbage_bytes_drop_the_line);
    RUN_TEST(test_classify_final_results);
    RUN_TEST(test_classify_other_lines);
    RUN_TEST(test_param_int);
    RUN_TEST(test_parse_registration);
}
