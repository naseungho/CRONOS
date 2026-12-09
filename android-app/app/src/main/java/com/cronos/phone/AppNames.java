package com.cronos.phone;

/**
 * "넷플릭스" ↔ "Netflix": both turned into the consonants they sound like (n t p l k t), vowels dropped,
 * so an English app name can be said in Hangul. Check: java app/src/main/java/com/cronos/phone/AppNames.java
 */
public class AppNames {
    // consonant classes: k (ㄱ g c k q), t (ㄷ ㅅ ㅈ ㅊ ㅌ d s z j t), p (ㅂ ㅍ b p f v), n, m, l (ㄹ l r); ㅇ/ㅎ/vowels drop
    static final char[] CHO = { 'k', 'k', 'n', 't', 't', 'l', 'm', 'p', 'p', 't', 't', 0, 't', 't', 't', 'k', 't', 'p', 0 };
    static final char[] JONG = { 0, 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'p', 't', 't', 'p', 'l', 'm', 'p', 'p', 't', 't', 'n', 't', 't', 'k', 't', 'p', 0 };

    /** the sound skeleton of a spoken (Hangul) or written (Latin) name; "" if it has neither */
    static String skeleton(String s) {
        StringBuilder out = new StringBuilder();
        String w = s.toLowerCase();
        for (int i = 0; i < w.length(); i++) {
            char c = w.charAt(i);
            if (c >= 0xAC00 && c <= 0xD7A3) { // a Hangul syllable: 초성, 중성 (dropped), 종성
                int v = c - 0xAC00;
                add(out, CHO[v / 588]);
                add(out, JONG[v % 28]);
            } else if (c >= 'a' && c <= 'z') {
                char next = i + 1 < w.length() ? w.charAt(i + 1) : ' ';
                boolean vowelNext = "aeiouy".indexOf(next) >= 0;
                switch (c) {
                    case 'c': if (next == 'h') { add(out, 't'); i++; } else add(out, "eiy".indexOf(next) >= 0 ? 't' : 'k'); break;
                    case 'p': if (next == 'h') { add(out, 'p'); i++; } else add(out, 'p'); break;
                    case 's': if (next == 'h') i++; add(out, 't'); break;
                    case 't': if (next == 'h') i++; add(out, 't'); break;
                    case 'x': add(out, 'k'); add(out, 't'); break;
                    case 'q': case 'k': case 'g': add(out, 'k'); break;
                    case 'd': case 'z': case 'j': add(out, 't'); break;
                    case 'b': case 'f': case 'v': add(out, 'p'); break;
                    case 'n': add(out, 'n'); if (next == 'g') i++; break; // "ng" is ㅇ, which drops
                    case 'm': add(out, 'm'); break;
                    case 'l': add(out, 'l'); break;
                    case 'r': if (vowelNext) add(out, 'l'); break; // "discord": an r before a consonant isn't said in Korean
                    default: break; // vowels, h, w, y
                }
            }
        }
        return out.toString();
    }

    // repeats collapse: "카카오" and "kakao" both give k
    static void add(StringBuilder out, char c) {
        if (c != 0 && (out.length() == 0 || out.charAt(out.length() - 1) != c)) out.append(c);
    }

    /** a Hangul name said for a Latin app label: same skeleton, at least two sounds long */
    static boolean soundsLike(String spoken, String label) {
        if (!label.matches(".*[A-Za-z].*")) return false;
        String a = skeleton(spoken), b = skeleton(label);
        return a.length() >= 2 && a.equals(b);
    }

    public static void main(String[] args) {
        String[][] same = {
            { "유튜브", "YouTube" }, { "인스타그램", "Instagram" }, { "넷플릭스", "Netflix" }, { "스포티파이", "Spotify" },
            { "틱톡", "TikTok" }, { "페이스북", "Facebook" }, { "왓츠앱", "WhatsApp" }, { "줌", "Zoom" }, { "디스코드", "Discord" },
            { "텔레그램", "Telegram" }, { "핀터레스트", "Pinterest" }, { "링크드인", "LinkedIn" },
        };
        for (String[] p : same) if (!soundsLike(p[0], p[1])) throw new AssertionError(p[0] + " ≠ " + p[1] + ": " + skeleton(p[0]) + " vs " + skeleton(p[1]));
        String[][] differ = { { "유튜브", "Netflix" }, { "카톡", "TikTok" }, { "줌", "Gmail" }, { "메모", "Samsung Notes" } };
        for (String[] p : differ) if (soundsLike(p[0], p[1])) throw new AssertionError(p[0] + " = " + p[1]);
        System.out.println("AppNames: all checks passed");
    }
}
