/*
 * at.h - AT response handling: bytes to lines, lines to meaning.
 *
 * Two independent pieces, both pure functions of their input:
 *
 * 1. The line assembler turns a byte stream into complete lines. A line ends
 *    at CR or LF, so "\r\n", "\n", "\r" and "\n\r" all work, and the empty
 *    lines produced by those pairs are skipped. A line longer than
 *    AT_LINE_MAX is dropped up to its terminator and reported once as
 *    AT_RX_OVERLONG; a line containing control or non-ASCII bytes is dropped
 *    and reported as AT_RX_INVALID. Neither can overrun the buffer, and the
 *    assembler is back in step at the next terminator.
 *
 * 2. The parser classifies a complete line (V.250 / 3GPP TS 27.007):
 *      OK                          final result, success
 *      ERROR, NO CARRIER, ...      final result, failure
 *      +CME ERROR: <n>             final result, failure with a code
 *      AT...                       command echo (if ATE0 has not taken effect)
 *      +NAME: params               information response or unsolicited
 *                                  result code (URC). The parser cannot tell
 *                                  which: "+CEREG: 1" may be either. The
 *                                  caller decides from context - a line whose
 *                                  prefix matches the command in flight is
 *                                  its response, anything else is a URC.
 *      anything else               other (e.g. a bare information line)
 */
#ifndef AT_H
#define AT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define AT_LINE_MAX 128 /* longest line kept, excluding the terminator */

/* ---- line assembler ---------------------------------------------------- */

typedef enum {
    AT_RX_NONE,     /* byte consumed, no complete line yet */
    AT_RX_LINE,     /* a complete line is ready: at_line_text() */
    AT_RX_OVERLONG, /* a line longer than AT_LINE_MAX was discarded */
    AT_RX_INVALID   /* a line with control/non-ASCII bytes was discarded */
} at_rx_t;

typedef struct at_line {
    char text[AT_LINE_MAX + 1];
    size_t len;
    bool overlong; /* current line exceeded AT_LINE_MAX */
    bool invalid;  /* current line contained a bad byte */
    bool complete; /* text holds a finished line; reset on next byte */
} at_line_t;

void at_line_init(at_line_t *al);
at_rx_t at_line_feed(at_line_t *al, uint8_t byte);
/* The last complete line, NUL-terminated. Valid until the next feed. */
const char *at_line_text(const at_line_t *al);

/* ---- line parser ------------------------------------------------------- */

typedef enum {
    AT_KIND_OK,
    AT_KIND_ERROR,     /* ERROR or another V.250 failure result code */
    AT_KIND_CME_ERROR, /* +CME ERROR: or +CMS ERROR: */
    AT_KIND_ECHO,      /* starts with "AT" */
    AT_KIND_PREFIXED,  /* "+NAME:..." information response or URC */
    AT_KIND_OTHER
} at_kind_t;

/* Classify a complete line. For AT_KIND_CME_ERROR, *cme (if not NULL) gets
 * the numeric code, or -1 when the modem reported text (AT+CMEE=2) or the
 * code could not be parsed. */
at_kind_t at_classify(const char *line, int *cme);

static inline bool at_kind_is_final(at_kind_t k)
{
    return k == AT_KIND_OK || k == AT_KIND_ERROR || k == AT_KIND_CME_ERROR;
}

/* True if line starts with prefix, e.g. at_has_prefix(line, "+CEREG:"). */
bool at_has_prefix(const char *line, const char *prefix);

/* Pointer to the parameters after "+NAME:" with leading spaces skipped, or
 * NULL if the line has no ':'. */
const char *at_params(const char *line);

/* Read the index-th comma-separated parameter of a "+NAME: a,b,..." line as
 * a decimal integer. Quoted parameters are skipped correctly even when they
 * contain commas. Returns false if the parameter is missing, empty, quoted,
 * not a number, or outside the int32 range. */
bool at_param_int(const char *line, unsigned index, int32_t *out);

/* ---- network registration (+CREG / +CEREG, 3GPP TS 27.007) ------------- */

typedef enum {
    AT_REG_NOT_SEARCHING = 0, /* not registered, not searching */
    AT_REG_HOME = 1,          /* registered, home network */
    AT_REG_SEARCHING = 2,     /* not registered, searching */
    AT_REG_DENIED = 3,        /* registration denied */
    AT_REG_UNKNOWN = 4,       /* e.g. out of coverage */
    AT_REG_ROAMING = 5        /* registered, roaming */
    /* 6..10 exist (SMS-only, emergency-only, ...); none of them give us a
     * data path, so they are treated as "not registered". */
} at_reg_stat_t;

/* Extract <stat> from a +CREG:/+CEREG: line.
 *  read_response = true:  reply to AT+CEREG?  "+CEREG: <n>,<stat>[,...]"
 *  read_response = false: URC                 "+CEREG: <stat>[,...]"
 * Returns false if the line is malformed or stat is outside 0..10. */
bool at_parse_reg(const char *line, bool read_response, int32_t *stat);

static inline bool at_reg_is_registered(int32_t stat)
{
    return stat == AT_REG_HOME || stat == AT_REG_ROAMING;
}

#endif /* AT_H */
