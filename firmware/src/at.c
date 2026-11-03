/* at.c - AT line assembler and response parser. See at.h. */
#include "at.h"

#include <string.h>

/* ---- line assembler ---------------------------------------------------- */

void at_line_init(at_line_t *al)
{
    al->text[0] = '\0';
    al->len = 0u;
    al->overlong = false;
    al->invalid = false;
    al->complete = false;
}

static at_rx_t end_of_line(at_line_t *al)
{
    at_rx_t result;

    if (al->overlong) {
        result = AT_RX_OVERLONG;
    } else if (al->invalid) {
        result = AT_RX_INVALID;
    } else if (al->len == 0u) {
        return AT_RX_NONE; /* blank line, e.g. the LF of a CR LF pair */
    } else {
        al->text[al->len] = '\0';
        al->complete = true; /* keep text until the next byte arrives */
        return AT_RX_LINE;
    }
    al->len = 0u;
    al->overlong = false;
    al->invalid = false;
    return result;
}

at_rx_t at_line_feed(at_line_t *al, uint8_t byte)
{
    if (al->complete) {
        al->complete = false;
        al->len = 0u;
    }
    if (byte == '\r' || byte == '\n') {
        return end_of_line(al);
    }
    if (al->overlong) {
        return AT_RX_NONE; /* discard until the terminator */
    }
    if (byte < 0x20u || byte > 0x7Eu) {
        al->invalid = true; /* keep counting length; drop at terminator */
    }
    if (al->len >= AT_LINE_MAX) {
        al->overlong = true;
        return AT_RX_NONE;
    }
    al->text[al->len] = (char)byte;
    al->len++;
    return AT_RX_NONE;
}

const char *at_line_text(const at_line_t *al)
{
    return al->complete ? al->text : "";
}

/* ---- line parser ------------------------------------------------------- */

bool at_has_prefix(const char *line, const char *prefix)
{
    return strncmp(line, prefix, strlen(prefix)) == 0;
}

const char *at_params(const char *line)
{
    const char *p = strchr(line, ':');

    if (p == NULL) {
        return NULL;
    }
    p++;
    while (*p == ' ') {
        p++;
    }
    return p;
}

/* Parse an optionally signed decimal number occupying exactly [p, end). */
static bool parse_int(const char *p, const char *end, int32_t *out)
{
    bool negative = false;
    int64_t value = 0;

    while (p < end && *p == ' ') {
        p++;
    }
    while (end > p && end[-1] == ' ') {
        end--;
    }
    if (p < end && (*p == '-' || *p == '+')) {
        negative = (*p == '-');
        p++;
    }
    if (p == end) {
        return false;
    }
    for (; p < end; p++) {
        if (*p < '0' || *p > '9') {
            return false;
        }
        value = value * 10 + (*p - '0');
        if (value > (int64_t)INT32_MAX + 1) {
            return false; /* stop before int64 could overflow */
        }
    }
    if (negative) {
        value = -value;
    }
    if (value > INT32_MAX || value < INT32_MIN) {
        return false;
    }
    *out = (int32_t)value;
    return true;
}

bool at_param_int(const char *line, unsigned index, int32_t *out)
{
    const char *p = at_params(line);
    unsigned field = 0u;

    if (p == NULL) {
        return false;
    }
    for (;;) {
        const char *start = p;
        bool quoted = false;

        /* find the end of this field, skipping commas inside quotes */
        while (*p != '\0' && (quoted || *p != ',')) {
            if (*p == '"') {
                quoted = !quoted;
            }
            p++;
        }
        if (quoted) {
            return false; /* unterminated quote: malformed line */
        }
        if (field == index) {
            return parse_int(start, p, out);
        }
        if (*p == '\0') {
            return false; /* fewer fields than asked for */
        }
        p++; /* skip the comma */
        field++;
    }
}

static const char *const failure_codes[] = {
    /* V.250 final result codes that end a command unsuccessfully */
    "ERROR", "NO CARRIER", "BUSY", "NO ANSWER", "NO DIALTONE",
};

at_kind_t at_classify(const char *line, int *cme)
{
    size_t i;

    if (strcmp(line, "OK") == 0) {
        return AT_KIND_OK;
    }
    for (i = 0u; i < sizeof failure_codes / sizeof failure_codes[0]; i++) {
        if (strcmp(line, failure_codes[i]) == 0) {
            return AT_KIND_ERROR;
        }
    }
    if (at_has_prefix(line, "+CME ERROR:") || at_has_prefix(line, "+CMS ERROR:")) {
        if (cme != NULL) {
            int32_t code = -1;
            *cme = (at_param_int(line, 0u, &code) && code >= 0) ? (int)code : -1;
        }
        return AT_KIND_CME_ERROR;
    }
    if ((line[0] == 'A' || line[0] == 'a') && (line[1] == 'T' || line[1] == 't')) {
        return AT_KIND_ECHO;
    }
    if (line[0] == '+' && strchr(line, ':') != NULL) {
        return AT_KIND_PREFIXED;
    }
    return AT_KIND_OTHER;
}

/* ---- network registration ---------------------------------------------- */

bool at_parse_reg(const char *line, bool read_response, int32_t *stat)
{
    int32_t value = 0;

    if (!at_has_prefix(line, "+CEREG:") && !at_has_prefix(line, "+CREG:")) {
        return false;
    }
    if (read_response) {
        int32_t n = 0;
        /* the first field is the <n> URC mode, 0..5 */
        if (!at_param_int(line, 0u, &n) || n < 0 || n > 5) {
            return false;
        }
    }
    if (!at_param_int(line, read_response ? 1u : 0u, &value)) {
        return false;
    }
    if (value < 0 || value > 10) {
        return false;
    }
    *stat = value;
    return true;
}
