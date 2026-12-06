/* Worked examples for the read_code study guide; see examples.js for the format. */
export default [
  {
    id: 'read-code-promotion',
    title: 'Integer promotion and where values wrap',
    explain: `Both <code>uint8_t</code> operands become <code>int</code> before the add, so <code>a + b</code> is 300; it only becomes 44 when stored back into 8 bits. <code>~m</code> flips all 32 bits of the promoted <code>int</code>, giving -16, not 0xF0. Say the rule aloud in an interview ("promoted to int, truncated on the store") and remember that integer division truncates toward zero.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

int main(void)
{
    uint8_t a = 200, b = 100;
    /* Both uint8_t operands are promoted to int before the add. */
    printf("a + b         = %d\n", a + b);           /* int 300 */

    /* Truncation happens only when the int is stored back into 8 bits. */
    uint8_t sum = (uint8_t)(a + b);
    printf("(uint8_t)sum  = %d\n", sum);             /* 300 - 256 = 44 */

    uint8_t m = 0x0F;
    /* ~ works on the promoted int 0x0000000F, so the 24 high bits flip too. */
    printf("~m            = %d (0x%X)\n", ~m, (unsigned)~m);
    printf("(uint8_t)~m   = 0x%X\n", (unsigned)(uint8_t)~m);

    int x = 100, y = 200;
    /* int -100, then reduced modulo 65536 on the store. */
    uint16_t d = (uint16_t)(x - y);
    printf("d             = %u\n", (unsigned)d);     /* 65436 */

    /* Division truncates toward zero; % takes the sign of the left operand. */
    printf("-7 / 2 = %d, -7 %% 2 = %d\n", -7 / 2, -7 % 2);
    return 0;
}
`,
    prints: 'a + b         = 300\n(uint8_t)sum  = 44\n~m            = -16 (0xFFFFFFF0)\n(uint8_t)~m   = 0xF0\nd             = 65436\n-7 / 2 = -3, -7 % 2 = -1\n',
  },
  {
    id: 'read-code-sign-compare',
    title: 'Signed meets unsigned in a comparison',
    explain: `When an <code>int</code> meets an <code>unsigned</code> or <code>size_t</code>, the <code>int</code> is converted to unsigned, so -1 becomes 4294967295 and <code>-1 &lt; 1u</code> is false. The casts here spell out what the compiler does silently (and <code>-Wextra</code> would warn about the bare forms). The countdown loop shows the safe pattern <code>k-- &gt; 0</code> instead of the endless <code>k &gt;= 0</code>.`,
    code: String.raw`#include <stdio.h>
#include <stddef.h>

int main(void)
{
    int i = -1;
    unsigned u = 1;
    /* Writing  i < u  converts i to unsigned first (-Wextra warns).
       The casts below spell out exactly what the compiler would do. */
    printf("(unsigned)-1  = %u\n", (unsigned)i);
    printf("i < u         -> %d\n", (unsigned)i < u);
    /* sizeof yields size_t (unsigned), so -1 > sizeof(int) is true. */
    printf("-1 > sizeof   -> %d\n", (size_t)i > sizeof(int));
    /* A correct mixed test: check the sign before converting. */
    printf("safe i < u    -> %d\n", i < 0 || (unsigned)i < u);

    /* "for (unsigned k = n - 1; k >= 0; k--)" never ends: an unsigned
       value is always >= 0. Test first, then decrement: */
    unsigned n = 3;
    printf("countdown:");
    for (unsigned k = n; k-- > 0; )
        printf(" %u", k);
    printf("\n");

    /* Unsigned arithmetic wraps modulo 2^32: well defined. */
    unsigned z = 0;
    z--;
    printf("0u - 1        = %u\n", z);
    return 0;
}
`,
    prints: '(unsigned)-1  = 4294967295\ni < u         -> 0\n-1 > sizeof   -> 1\nsafe i < u    -> 1\ncountdown: 2 1 0\n0u - 1        = 4294967295\n',
  },
  {
    id: 'read-code-sizeof',
    title: 'sizeof on arrays, pointers and structs',
    explain: `<code>sizeof s</code> counts the whole array including the <code>'\\0'</code>, while <code>strlen</code> stops before it. Once the array decays to a pointer (assigned, or passed to a function) <code>sizeof</code> gives the pointer size, 4 on a 32-bit target. For structs, place each member at a multiple of its alignment and round the total up: <code>1 + 3 pad + 4 + 2 + 2 pad = 12</code>.`,
    code: String.raw`#include <stdio.h>
#include <string.h>
#include <stdint.h>
#include <stddef.h>

struct rec {
    uint8_t  tag;     /* offset 0, then 3 bytes of padding */
    uint32_t value;   /* offset 4: aligned to 4 */
    uint16_t crc;     /* offset 8, then 2 bytes of tail padding */
};

/* An array parameter is really a pointer; clang even warns if you
   write  char s[]  here and take sizeof of it. */
static size_t size_in_callee(const char *p)
{
    return sizeof p;
}

int main(void)
{
    char s[] = "UART";            /* 4 characters + '\0' */
    const char *p = s;            /* the array decays to a pointer */
    int arr[10];

    printf("sizeof s       = %zu\n", sizeof s);
    printf("strlen(s)      = %zu\n", strlen(s));
    printf("sizeof p       = %zu\n", sizeof p);
    printf("in callee      = %zu\n", size_in_callee(s));
    printf("arr elements   = %zu\n", sizeof arr / sizeof arr[0]);
    printf("offset of value %zu, crc %zu\n",
           offsetof(struct rec, value), offsetof(struct rec, crc));
    printf("sizeof rec     = %zu\n", sizeof(struct rec));
    return 0;
}
`,
    prints: 'sizeof s       = 5\nstrlen(s)      = 4\nsizeof p       = 4\nin callee      = 4\narr elements   = 10\noffset of value 4, crc 8\nsizeof rec     = 12\n',
  },
  {
    id: 'read-code-macros',
    title: 'Macro expansion, precedence and static locals',
    explain: `Expand macros on paper: <code>SQUARE(1 + 2)</code> becomes <code>1 + 2 * 1 + 2</code>, which is 5. <code>MAX(i++, j)</code> is defined (the <code>?:</code> has a sequence point after the condition) but increments <code>i</code> twice. A <code>static</code> local is initialised once and keeps its value between calls. Precedence traps such as <code>x &amp; MASK == MASK</code> and <code>1 &lt;&lt; 2 + 3</code> are flagged by <code>-Wall</code>; the fix is always parentheses.`,
    code: String.raw`#include <stdio.h>

#define SQUARE(x)     x * x
#define SQUARE_OK(x)  ((x) * (x))
#define MAX(a, b)     ((a) > (b) ? (a) : (b))

static int next_id(void)
{
    static int id = 10;   /* initialised once, keeps its value between calls */
    return id++;
}

int main(void)
{
    /* Expands to 1 + 2 * 1 + 2 */
    printf("SQUARE(1 + 2)    = %d\n", SQUARE(1 + 2));
    printf("SQUARE_OK(1 + 2) = %d\n", SQUARE_OK(1 + 2));

    /* ((i++) > (j) ? (i++) : (j)): 5 > 3, i becomes 6, then the
       chosen branch yields 6 and leaves i at 7. */
    int i = 5, j = 3;
    int m = MAX(i++, j);
    printf("MAX(i++, j)      = %d, i = %d\n", m, i);

    /* + binds tighter than <<, so 1 << 2 + 3 means 1 << 5. Clang warns
       about the bare form; the parentheses show what it means. */
    printf("1 << (2 + 3)     = %d\n", 1 << (2 + 3));

    /* Separate statements: the order of the three calls is fixed. */
    int a = next_id();
    int b = next_id();
    int c = next_id();
    printf("next_id x3       = %d %d %d\n", a, b, c);
    return 0;
}
`,
    prints: 'SQUARE(1 + 2)    = 5\nSQUARE_OK(1 + 2) = 9\nMAX(i++, j)      = 6, i = 7\n1 << (2 + 3)     = 32\nnext_id x3       = 10 11 12\n',
  },
];
