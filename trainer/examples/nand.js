/* Worked examples for the nand study guide; see examples.js for the format. */
export default [
  {
    id: 'nand-addr-split',
    title: 'Page, block and column from a byte offset',
    explain: `With power-of-two geometry, a byte offset splits into a column (offset within the page), a page within the block and a block number, using shifts and masks or plain division. The <b>row address</b> (block × pages per block + page) goes out as the address cycles after the two column bytes. The last lines show why there is no overwrite in place: programming can only clear bits (an AND), so only an erase brings a page back to 0xFF.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

#define PAGE_SIZE        2048u    /* data bytes per page (spare area not counted) */
#define PAGES_PER_BLOCK  64u
#define BLOCKS           1024u

int main(void)
{
    uint32_t offset = 5000000u;                 /* byte offset in the data area */
    uint32_t page_index = offset / PAGE_SIZE;
    uint32_t column = offset % PAGE_SIZE;
    uint32_t block = page_index / PAGES_PER_BLOCK;
    uint32_t page = page_index % PAGES_PER_BLOCK;
    uint32_t row = block * PAGES_PER_BLOCK + page;

    printf("capacity %u MiB\n", (unsigned)(BLOCKS * PAGES_PER_BLOCK * PAGE_SIZE >> 20));
    printf("offset %u -> block %u, page %u, column %u\n", (unsigned)offset,
           (unsigned)block, (unsigned)page, (unsigned)column);
    /* Same split with shifts: 2048 = 2^11, 64 = 2^6. */
    printf("by shifts  -> block %u, page %u, column %u\n",
           (unsigned)(offset >> 17), (unsigned)((offset >> 11) & 63u),
           (unsigned)(offset & 2047u));
    /* 00h, 2 column cycles, 3 row cycles, 30h: low byte first. */
    printf("cycles: 00 %02X %02X %02X %02X %02X 30\n",
           (unsigned)(column & 0xFF), (unsigned)(column >> 8),
           (unsigned)(row & 0xFF), (unsigned)(row >> 8 & 0xFF),
           (unsigned)(row >> 16 & 0xFF));

    uint8_t cell = 0xFF;                        /* erased: all ones */
    cell &= 0x3C;                               /* program can only clear bits */
    printf("program 0x3C -> 0x%02X\n", (unsigned)cell);
    cell &= 0xC3;                               /* "overwrite" with 0xC3 */
    printf("then 0xC3    -> 0x%02X (needs an erase first)\n", (unsigned)cell);
    return 0;
}
`,
    prints: 'capacity 128 MiB\noffset 5000000 -> block 38, page 9, column 832\nby shifts  -> block 38, page 9, column 832\ncycles: 00 40 03 89 09 00 30\nprogram 0x3C -> 0x3C\nthen 0xC3    -> 0x00 (needs an erase first)\n',
  },
  {
    id: 'nand-hamming-ecc',
    title: 'Hamming code corrects one flipped bit',
    explain: `Parity bits sit at positions 1, 2, 4 and 8, so the <b>syndrome</b> (the XOR of the positions of every set bit) is 0 for a good codeword and equals the position of a single flipped bit. That is the idea behind all NAND ECC; real controllers use BCH or LDPC over whole sectors. The last case shows why plain Hamming is not enough: two errors give a wrong "correction", which is why SECDED adds an overall parity bit and why stronger codes are needed as NAND wears.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

/* Hamming(12,8): bit i of the codeword is position i (1..12). */
static const unsigned data_pos[8] = { 3, 5, 6, 7, 9, 10, 11, 12 };

static unsigned syndrome(uint16_t cw)
{
    unsigned s = 0;
    for (unsigned i = 1; i <= 12; i++)
        if (cw >> i & 1u) s ^= i;
    return s;
}

static uint16_t encode(uint8_t d)
{
    uint16_t cw = 0;
    for (unsigned k = 0; k < 8; k++)
        if (d >> k & 1u) cw |= (uint16_t)(1u << data_pos[k]);
    unsigned s = syndrome(cw);
    for (unsigned k = 0; k < 4; k++)            /* parity at positions 1,2,4,8 */
        if (s >> k & 1u) cw |= (uint16_t)(1u << (1u << k));
    return cw;
}

static uint8_t decode(uint16_t cw, unsigned *s)
{
    *s = syndrome(cw);
    if (*s >= 1 && *s <= 12) cw ^= (uint16_t)(1u << *s);   /* flip it back */
    uint8_t d = 0;
    for (unsigned k = 0; k < 8; k++)
        if (cw >> data_pos[k] & 1u) d |= (uint8_t)(1u << k);
    return d;
}

int main(void)
{
    unsigned s;
    uint16_t cw = encode(0xA7);
    printf("codeword 0x%04X, syndrome %u\n", (unsigned)cw, syndrome(cw));
    uint8_t d = decode(cw ^ (1u << 6), &s);     /* flip position 6 */
    printf("1 error:  syndrome %u, data 0x%02X\n", s, (unsigned)d);
    d = decode(cw ^ (1u << 3) ^ (1u << 5), &s); /* flip positions 3 and 5 */
    printf("2 errors: syndrome %u, data 0x%02X (wrong)\n", s, (unsigned)d);
    return 0;
}
`,
    prints: 'codeword 0x147C, syndrome 0\n1 error:  syndrome 6, data 0xA7\n2 errors: syndrome 6, data 0xA0 (wrong)\n',
  },
  {
    id: 'nand-bad-blocks',
    title: 'Bad block table and replacement',
    explain: `The factory marks bad blocks with a non-0xFF byte in the spare area, so the scan reads those markers <b>before anything is erased</b> and records them in a bitmap. Logical blocks map only to good blocks, with the rest held as spares. When a program reports failure in status bit 0, the block is retired into the table and its logical block is pointed at a spare (after moving the data); nothing else has to move.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

#define BLOCKS   16
#define LOGICAL  10

static uint8_t marker[BLOCKS];           /* spare byte 0 of each block's page 0 */
static uint32_t bad;                     /* bad block table: one bit per block */
static int l2p[LOGICAL], spares[BLOCKS], nspares;

int main(void)
{
    for (int b = 0; b < BLOCKS; b++) marker[b] = 0xFF;
    marker[3] = 0x00;                    /* factory-marked bad blocks */
    marker[11] = 0x00;

    printf("factory bad:");
    for (int b = 0; b < BLOCKS; b++)     /* scan before the first erase */
        if (marker[b] != 0xFF) { bad |= 1u << b; printf(" %d", b); }
    printf("\n");

    int n = 0;
    for (int b = 0; b < BLOCKS; b++) {
        if (bad >> b & 1u) continue;
        if (n < LOGICAL) l2p[n++] = b;
        else spares[nspares++] = b;
    }
    printf("map:");
    for (int i = 0; i < LOGICAL; i++) printf(" %d", l2p[i]);
    printf(" | %d spares\n", nspares);

    uint8_t status = 0x41;               /* program on block 7: ready, FAIL */
    int victim = 6;                      /* logical block 6 lives in block 7 */
    if (status & 0x01) {
        bad |= 1u << l2p[victim];        /* grown bad block: retire it */
        l2p[victim] = spares[--nspares]; /* data is rewritten to the spare */
        printf("block 7 failed: logical %d -> block %d, %d spares left\n",
               victim, l2p[victim], nspares);
    }
    printf("table 0x%04X\n", (unsigned)bad);
    return 0;
}
`,
    prints: 'factory bad: 3 11\nmap: 0 1 2 4 5 6 7 8 9 10 | 4 spares\nblock 7 failed: logical 6 -> block 15, 3 spares left\ntable 0x0888\n',
  },
  {
    id: 'nand-ftl-gc',
    title: 'Tiny FTL: out-of-place writes, GC and write amplification',
    explain: `Every host write goes to the next free page and the old copy is just marked invalid; the map is updated to point at the new page. When free blocks run low, <b>greedy GC</b> picks the block with the fewest valid pages, copies those forward and erases it, and new blocks are taken <b>least-worn first</b> (dynamic wear levelling). The copies are why NAND writes exceed host writes: <b>write amplification</b> = NAND page writes ÷ host page writes.`,
    code: String.raw`#include <stdio.h>

#define BLOCKS 4
#define PPB    4                   /* pages per block */
#define LPAGES 9                   /* logical pages: 7 of 16 hidden (OP) */
enum { FREE, VALID, INVALID };

static int state[BLOCKS][PPB], owner[BLOCKS][PPB], erases[BLOCKS];
static int l2p[LPAGES];            /* physical page, or -1 if unmapped */
static int active = -1, wp = PPB, host_w, nand_w;

static int is_free(int b) { return b != active && state[b][0] == FREE; }

static void program(int lpn)       /* out-of-place write of one page */
{
    if (wp == PPB) {               /* open the least-worn free block */
        int best = -1;
        for (int b = 0; b < BLOCKS; b++)
            if (is_free(b) && (best < 0 || erases[b] < erases[best])) best = b;
        active = best;
        wp = 0;
    }
    if (l2p[lpn] >= 0) state[l2p[lpn] / PPB][l2p[lpn] % PPB] = INVALID;
    state[active][wp] = VALID;
    owner[active][wp] = lpn;       /* spare area records the logical page */
    l2p[lpn] = active * PPB + wp++;
    nand_w++;
}

static void gc(void)               /* greedy: fewest valid pages */
{
    int victim = -1, best = PPB + 1;
    for (int b = 0; b < BLOCKS; b++) {
        int v = 0;
        if (is_free(b) || (b == active && wp < PPB)) continue;
        for (int p = 0; p < PPB; p++) v += state[b][p] == VALID;
        if (v < best) { best = v; victim = b; }
    }
    for (int p = 0; p < PPB; p++)
        if (state[victim][p] == VALID) program(owner[victim][p]);
    for (int p = 0; p < PPB; p++) state[victim][p] = FREE;
    erases[victim]++;
    if (victim == active) active = -1;  /* it was full: open a new one next */
    printf("GC block %d: copied %d, erases %d\n", victim, best, erases[victim]);
}

static void host_write(int lpn)
{
    int nfree = 0;
    for (int b = 0; b < BLOCKS; b++) nfree += is_free(b);
    if (wp == PPB && nfree <= 1) gc();   /* keep one free block for GC */
    program(lpn);
    host_w++;
}

int main(void)
{
    for (int i = 0; i < LPAGES; i++) l2p[i] = -1;
    for (int i = 0; i < LPAGES; i++) host_write(i);      /* fill once */
    for (int i = 0; i < 16; i++) host_write(i * 5 % 9);  /* scattered rewrites */
    printf("host %d, nand %d, WA %d.%02d\n", host_w, nand_w,
           nand_w / host_w, nand_w * 100 / host_w % 100);
    printf("erases: %d %d %d %d\n", erases[0], erases[1], erases[2], erases[3]);
    return 0;
}
`,
    prints: 'GC block 0: copied 2, erases 1\nGC block 1: copied 2, erases 1\nGC block 3: copied 2, erases 1\nGC block 0: copied 2, erases 2\nGC block 2: copied 1, erases 1\nGC block 1: copied 2, erases 2\nhost 25, nand 36, WA 1.44\nerases: 2 2 1 1\n',
  },
];
