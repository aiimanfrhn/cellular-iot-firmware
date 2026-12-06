/* Worked examples for the networking study guide; see examples.js for the format. */
export default [
  {
    id: 'net-ipv4-parse',
    title: 'Parsing an IPv4 header safely',
    explain: `Every multi-byte field is assembled from bytes in big-endian order, so the code works at any alignment and on any CPU; casting the buffer to a struct pointer could fault or read padding. Each length is checked before it is used, including the packet's own <b>total length</b> field, which must never be trusted. Note the <code>(uint32_t)</code> casts in <code>get_be32</code>: <code>p[0] &lt;&lt; 24</code> on a promoted <code>int</code> overflows for bytes of 0x80 and above.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <stddef.h>

static uint16_t get_be16(const uint8_t *p) { return (uint16_t)((p[0] << 8) | p[1]); }

static uint32_t get_be32(const uint8_t *p)
{
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8) | p[3];
}

static int parse_ipv4(const uint8_t *pkt, size_t len)
{
    if (len < 20) return -1;                    /* shorter than any header */
    unsigned version = pkt[0] >> 4;
    unsigned ihl = (pkt[0] & 0x0Fu) * 4u;       /* header length in bytes */
    if (version != 4 || ihl < 20 || ihl > len) return -2;
    unsigned total = get_be16(pkt + 2);
    if (total < ihl || total > len) return -3;  /* never trust the packet */
    uint32_t s = get_be32(pkt + 12), d = get_be32(pkt + 16);
    printf("v%u ihl=%u total=%u ttl=%u proto=%u\n",
           version, ihl, total, (unsigned)pkt[8], (unsigned)pkt[9]);
    printf("%u.%u.%u.%u -> %u.%u.%u.%u\n",
           (unsigned)(s >> 24), (unsigned)(s >> 16 & 0xFF),
           (unsigned)(s >> 8 & 0xFF), (unsigned)(s & 0xFF),
           (unsigned)(d >> 24), (unsigned)(d >> 16 & 0xFF),
           (unsigned)(d >> 8 & 0xFF), (unsigned)(d & 0xFF));
    return 0;
}

int main(void)
{
    uint8_t pkt[28] = {                         /* IPv4 + 8-byte UDP header */
        0x45, 0x00, 0x00, 0x1C, 0x00, 0x01, 0x00, 0x00,
        0x40, 0x11, 0x00, 0x00, 0xC0, 0xA8, 0x01, 0x0A,
        0x08, 0x08, 0x08, 0x08, 0x13, 0x88, 0x00, 0x35,
        0x00, 0x08, 0x00, 0x00 };
    printf("full packet: %d\n", parse_ipv4(pkt, sizeof pkt));
    printf("truncated:   %d\n", parse_ipv4(pkt, 10));
    pkt[2] = 0x05;                              /* claims 1308 bytes */
    printf("lying total: %d\n", parse_ipv4(pkt, sizeof pkt));
    return 0;
}
`,
    prints: 'v4 ihl=20 total=28 ttl=64 proto=17\n192.168.1.10 -> 8.8.8.8\nfull packet: 0\ntruncated:   -1\nlying total: -3\n',
  },
  {
    id: 'net-vlan-walk',
    title: 'Walking 802.1Q and QinQ tags to the EtherType',
    explain: `After the two MAC addresses, a parser reads 16 bits: if it is a TPID (<code>0x8100</code>, or <code>0x88A8</code> for the QinQ outer tag) a 4-byte tag follows, with 3 priority bits, 1 DEI bit and a 12-bit VLAN ID. The loop keeps stepping over tags until it reaches the real EtherType, and checks the length before every read so a truncated frame is rejected rather than over-read.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <stddef.h>

static uint16_t get_be16(const uint8_t *p) { return (uint16_t)((p[0] << 8) | p[1]); }

/* Returns the EtherType, or -1 if the frame is too short. */
static int find_ethertype(const uint8_t *f, size_t len, size_t *payload)
{
    size_t off = 12;                       /* skip dst MAC and src MAC */
    for (;;) {
        if (off + 2 > len) return -1;
        unsigned type = get_be16(f + off);
        if (type != 0x8100 && type != 0x88A8) {
            *payload = off + 2;
            return (int)type;
        }
        if (off + 4 > len) return -1;
        unsigned tci = get_be16(f + off + 2);
        printf("  tag 0x%04X pcp=%u dei=%u vid=%u\n",
               type, tci >> 13, (tci >> 12) & 1u, tci & 0x0FFFu);
        off += 4;
    }
}

static void show(const char *name, const uint8_t *f, size_t len)
{
    size_t payload = 0;
    printf("%s:\n", name);
    int t = find_ethertype(f, len, &payload);
    if (t < 0) printf("  too short\n");
    else printf("  ethertype 0x%04X, payload at %zu\n", (unsigned)t, payload);
}

int main(void)
{
    uint8_t plain[14] = { [12] = 0x08, [13] = 0x00 };
    uint8_t tagged[18] = { [12] = 0x81, 0x00, 0xA0, 0x64, 0x08, 0x06 };
    uint8_t qinq[22] = { [12] = 0x88, 0xA8, 0x00, 0xC8,
                         0x81, 0x00, 0x00, 0x0A, 0x86, 0xDD };
    show("untagged", plain, sizeof plain);
    show("802.1Q", tagged, sizeof tagged);
    show("QinQ", qinq, sizeof qinq);
    show("cut short", tagged, 15);
    return 0;
}
`,
    prints: 'untagged:\n  ethertype 0x0800, payload at 14\n802.1Q:\n  tag 0x8100 pcp=5 dei=0 vid=100\n  ethertype 0x0806, payload at 18\nQinQ:\n  tag 0x88A8 pcp=0 dei=0 vid=200\n  tag 0x8100 pcp=0 dei=0 vid=10\n  ethertype 0x86DD, payload at 22\ncut short:\n  too short\n',
  },
  {
    id: 'net-longest-prefix',
    title: 'Subnet maths and longest-prefix match',
    explain: `A prefix length becomes a mask of leading ones; the code special-cases /0 because shifting a 32-bit value by 32 is undefined. The router keeps the matching route with the <b>longest</b> prefix, so 10.1.3.7 takes the /16 even though a /24 for 10.1.2.0 exists. The subnet check at the end is the host's ARP decision: same subnet means ARP for the target, otherwise ARP for the default gateway.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

#define IP(a, b, c, d) ((uint32_t)(a) << 24 | (uint32_t)(b) << 16 | \
                        (uint32_t)(c) << 8 | (uint32_t)(d))

static uint32_t mask_of(unsigned len)
{
    return len == 0 ? 0 : 0xFFFFFFFFu << (32 - len);   /* << 32 would be UB */
}

struct route { uint32_t net; unsigned len; const char *via; };

static const struct route table[] = {
    { IP(0, 0, 0, 0), 0, "default" }, { IP(10, 0, 0, 0), 8, "A" },
    { IP(10, 1, 0, 0), 16, "B" },     { IP(10, 1, 2, 0), 24, "C" },
};

static const struct route *lookup(uint32_t dst)
{
    const struct route *best = 0;
    for (unsigned i = 0; i < sizeof table / sizeof table[0]; i++)
        if ((dst & mask_of(table[i].len)) == table[i].net &&
            (!best || table[i].len > best->len))
            best = &table[i];
    return best;
}

int main(void)
{
    const uint32_t dsts[] = { IP(10, 1, 3, 7), IP(10, 1, 2, 9),
                              IP(10, 200, 0, 1), IP(192, 168, 1, 1) };
    for (unsigned i = 0; i < 4; i++) {
        const struct route *r = lookup(dsts[i]);
        printf("0x%08X -> /%u via %s\n", (unsigned)dsts[i], r->len, r->via);
    }

    uint32_t host = IP(192, 168, 1, 77), m = mask_of(26);
    printf("/26 net .%u bcast .%u hosts %u\n", (unsigned)(host & m & 0xFF),
           (unsigned)((host | ~m) & 0xFF), (unsigned)(~m - 1));
    uint32_t peer = IP(192, 168, 1, 130);
    printf("peer .130 is %s\n",
           (host & m) == (peer & m) ? "local: ARP for it" : "remote: ARP for gateway");
    return 0;
}
`,
    prints: '0x0A010307 -> /16 via B\n0x0A010209 -> /24 via C\n0x0AC80001 -> /8 via A\n0xC0A80101 -> /0 via default\n/26 net .64 bcast .127 hosts 62\npeer .130 is remote: ARP for gateway\n',
  },
  {
    id: 'net-checksum',
    title: 'IPv4 header checksum and the TTL update',
    explain: `The checksum is the one's-complement of the one's-complement sum of 16-bit words, with carries folded back in. Summing a correct header <i>including</i> its checksum gives 0xFFFF, so the complement is 0: that is the receive check. When a router decrements TTL it can patch the checksum from the old and new 16-bit word (RFC 1624, <code>HC' = ~(~HC + ~m + m')</code>) instead of re-summing the whole header; both give the same answer.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <stddef.h>

static uint16_t get_be16(const uint8_t *p) { return (uint16_t)((p[0] << 8) | p[1]); }

static uint16_t fold(uint32_t sum)
{
    while (sum >> 16) sum = (sum & 0xFFFFu) + (sum >> 16);  /* end-around carry */
    return (uint16_t)~sum;
}

static uint16_t ip_checksum(const uint8_t *p, size_t len)
{
    uint32_t sum = 0;
    for (size_t i = 0; i + 1 < len; i += 2) sum += get_be16(p + i);
    return fold(sum);
}

/* RFC 1624: HC' = ~(~HC + ~m + m') for one changed 16-bit word m. */
static uint16_t update(uint16_t hc, uint16_t old_w, uint16_t new_w)
{
    return fold((uint32_t)(uint16_t)~hc + (uint16_t)~old_w + new_w);
}

int main(void)
{
    uint8_t h[20] = { 0x45, 0x00, 0x00, 0x73, 0x00, 0x00, 0x40, 0x00,
                      0x40, 0x11, 0x00, 0x00, 0xC0, 0xA8, 0x00, 0x01,
                      0xC0, 0xA8, 0x00, 0xC7 };
    uint16_t c = ip_checksum(h, sizeof h);     /* checksum field is zero */
    h[10] = (uint8_t)(c >> 8);
    h[11] = (uint8_t)c;
    printf("checksum       0x%04X\n", (unsigned)c);
    printf("receive check  0x%04X (0 means valid)\n", (unsigned)ip_checksum(h, 20));

    uint16_t old_w = get_be16(h + 8);          /* TTL and protocol share a word */
    h[8]--;                                    /* TTL 64 -> 63 */
    uint16_t inc = update(c, old_w, get_be16(h + 8));
    h[10] = h[11] = 0;
    uint16_t full = ip_checksum(h, 20);
    printf("TTL %u: incremental 0x%04X, full 0x%04X\n",
           (unsigned)h[8], (unsigned)inc, (unsigned)full);
    return 0;
}
`,
    prints: 'checksum       0xB861\nreceive check  0x0000 (0 means valid)\nTTL 63: incremental 0xB961, full 0xB961\n',
  },
];
