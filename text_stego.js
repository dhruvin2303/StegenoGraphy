/**
 * StegLab — Text Steganography Core Engine
 *
 * Supports two modes (both with optional AES-256-GCM + PBKDF2-SHA256 encryption):
 *
 * 1) Zero-Width Unicode ("TSG1", 2 bits/invisible char):
 *    00 -> U+200B, 01 -> U+200C, 10 -> U+200D, 11 -> U+2060
 *
 * 2) Emoji Steganography ("ESG1", 4 bits/emoji = 2 emojis/byte):
 *    16 distinct single-code-point emojis representing hex nibbles 0x0..0xF.
 *
 * Packet layout ("TSG1" / "ESG1"):
 *   [0..3]  ASCII magic ("TSG1" or "ESG1")
 *   [4]     Version byte (0x01)
 *   [5]     Flags byte (bit 0 = 0x01: AES-256-GCM encrypted via PBKDF2-SHA256)
 *   [6..9]  uint32be payload byte length
 *   [10..]  UTF-8 secret text bytes, or [salt: 16B][iv: 12B][AES-256-GCM ciphertext + 16B tag]
 */
(() => {
  const MAGIC_ZW = new Uint8Array([0x54, 0x53, 0x47, 0x31]); // "TSG1"
  const MAGIC_EMOJI_V1 = new Uint8Array([0x45, 0x53, 0x47, 0x31]); // "ESG1" (legacy 16-emoji)
  const MAGIC_EMOJI_V2 = new Uint8Array([0x45, 0x53, 0x47, 0x32]); // "ESG2" (256-emoji salted)
  const VERSION = 0x01;
  const VERSION_V2 = 0x02;
  const HEADER_BYTES = 10;
  const HEADER_BYTES_V2 = 8; // 4 magic + 1 version + 1 flags + 2 uint16be length
  const FLAG_ENCRYPTED = 0x01;

  const SALT_BYTES = 16;
  const IV_BYTES = 12;
  const TAG_BYTES = 16;
  const ENCRYPTION_OVERHEAD = SALT_BYTES + IV_BYTES + TAG_BYTES;
  const PBKDF2_ITERATIONS = 100000;

  // 2-bit lookup table using 4 widely preserved zero-width Unicode code points
  const ZW_ALPHABET = ["\u200B", "\u200C", "\u200D", "\u2060"];
  const ZW_TO_BITS = new Map([
    ["\u200B", 0],
    ["\u200C", 1],
    ["\u200D", 2],
    ["\u2060", 3],
  ]);
  const ZW_REGEX = /[\u200B\u200C\u200D\u2060]/g;

  // Legacy 16-emoji palette (kept for backward-compatible ESG1 decoding)
  const EMOJI_ALPHABET_V1 = [
    "😀", "😎", "🚀", "🌟",
    "🔥", "💎", "🎯", "🌈",
    "⚡", "🍀", "🎵", "🌙",
    "🦋", "🍕", "🎮", "🔮",
  ];
  const EMOJI_TO_NIBBLE_V1 = new Map(EMOJI_ALPHABET_V1.map((e, i) => [e, i]));

  // 256 unique, single-code-point emojis (Emoji <= 11.0) extracted from Python `emoji==2.16.0`
  const EMOJI_ALPHABET_256 = [
    "🌀", "🌂", "🌅", "🌈", "🌋", "🌎", "🌐", "🌓", "🌖", "🌙", "🌜", "🌞", "🌭", "🌰", "🌳", "🌷",
    "🌹", "🌼", "🌿", "🍂", "🍅", "🍇", "🍊", "🍍", "🍐", "🍓", "🍕", "🍘", "🍛", "🍞", "🍡", "🍣",
    "🍧", "🍪", "🍭", "🍰", "🍲", "🍶", "🍹", "🍾", "🎁", "🎃", "🎇", "🎊", "🎍", "🎐", "🎓", "🎡",
    "🎤", "🎧", "🎫", "🎮", "🎰", "🎴", "🎷", "🎺", "🎽", "🎿", "🏂", "🏇", "🏏", "🏒", "🏠", "🏣",
    "🏦", "🏩", "🏭", "🏯", "🏸", "🐀", "🐃", "🐆", "🐈", "🐋", "🐎", "🐑", "🐔", "🐖", "🐚", "🐝",
    "🐠", "🐣", "🐧", "🐫", "🐮", "🐱", "🐴", "🐷", "🐹", "🐼", "👀", "👄", "👉", "👋", "👏", "👓",
    "👖", "👛", "👝", "👣", "👮", "👺", "👾", "💅", "💌", "💒", "💕", "💘", "💚", "💝", "💢", "💦",
    "💪", "💬", "💯", "💲", "💵", "💸", "💺", "💾", "📃", "📆", "📉", "📋", "📎", "📑", "📔", "📗",
    "📚", "📜", "📟", "📢", "📥", "📨", "📪", "📭", "📰", "📴", "📷", "📹", "📼", "🔁", "🔄", "🔇",
    "🔉", "🔌", "🔏", "🔒", "🔕", "🔗", "🔢", "🔧", "🔬", "🔯", "🔱", "🔼", "🕍", "🗻", "🗾", "😀",
    "😃", "😆", "😉", "😌", "😎", "😑", "😕", "😟", "😣", "😥", "😨", "😬", "😯", "😲", "😶", "😸",
    "😻", "😿", "🙂", "🙉", "🙌", "🚁", "🚄", "🚇", "🚊", "🚌", "🚑", "🚔", "🚗", "🚚", "🚜", "🚟",
    "🚢", "🚦", "🚩", "🚫", "🚱", "🚷", "🛄", "🛒", "🛬", "🛶", "🛹", "🤒", "🤕", "🤗", "🤚", "🤝",
    "🤡", "🤧", "🤩", "🤭", "🥀", "🥃", "🥈", "🥋", "🥎", "🥑", "🥔", "🥗", "🥚", "🥜", "🥟", "🥢",
    "🥦", "🥩", "🥫", "🥯", "🥴", "🥺", "🥾", "🦀", "🦃", "🦆", "🦉", "🦌", "🦎", "🦒", "🦖", "🦙",
    "🦜", "🦞", "🦢", "🦶", "🧁", "🧡", "🧣", "🧦", "🧩", "🧬", "🧯", "🧱", "🧴", "🧷", "🧺", "🧽",
  ];
  const EMOJI_TO_BYTE_V2 = new Map(EMOJI_ALPHABET_256.map((e, i) => [e, i]));

  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder("utf-8", { fatal: true });

  async function deriveAesKey(password, salt, usages) {
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      textEncoder.encode(password),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt,
        iterations: PBKDF2_ITERATIONS,
        hash: "SHA-256",
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      usages
    );
  }

  async function encryptPayload(plainBytes, password) {
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const key = await deriveAesKey(password, salt, ["encrypt"]);
    const cipherBuffer = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      plainBytes
    );
    const cipherBytes = new Uint8Array(cipherBuffer);
    const packed = new Uint8Array(SALT_BYTES + IV_BYTES + cipherBytes.length);
    packed.set(salt, 0);
    packed.set(iv, SALT_BYTES);
    packed.set(cipherBytes, SALT_BYTES + IV_BYTES);
    return packed;
  }

  async function decryptPayload(packedBytes, password) {
    if (packedBytes.length < ENCRYPTION_OVERHEAD) {
      throw new Error("Encrypted text payload is truncated or corrupted.");
    }
    const salt = packedBytes.slice(0, SALT_BYTES);
    const iv = packedBytes.slice(SALT_BYTES, SALT_BYTES + IV_BYTES);
    const cipherBytes = packedBytes.slice(SALT_BYTES + IV_BYTES);
    const key = await deriveAesKey(password, salt, ["decrypt"]);
    try {
      const plainBuffer = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv },
        key,
        cipherBytes
      );
      return new Uint8Array(plainBuffer);
    } catch {
      throw new Error("Decryption failed. Incorrect password or corrupted stego text.");
    }
  }

  function buildHeader({ isEncrypted, payloadLength }, magic = MAGIC_ZW) {
    const header = new Uint8Array(HEADER_BYTES);
    header.set(magic, 0);
    header[4] = VERSION;
    header[5] = isEncrypted ? FLAG_ENCRYPTED : 0;
    const view = new DataView(header.buffer);
    view.setUint32(6, payloadLength, false);
    return header;
  }

  function parseHeader(bytes, magic = MAGIC_ZW, label = "TSG1") {
    if (bytes.length < HEADER_BYTES) return null;
    for (let i = 0; i < 4; i++) {
      if (bytes[i] !== magic[i]) return null;
    }
    const version = bytes[4];
    if (version !== VERSION) {
      throw new Error(`Unsupported ${label} version: ${version}.`);
    }
    const flags = bytes[5];
    const isEncrypted = (flags & FLAG_ENCRYPTED) !== 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const payloadLength = view.getUint32(6, false);
    return { version, isEncrypted, payloadLength };
  }

  function whitenMask(salt, idx) {
    return (salt * 131 + idx * 73 + 0x5a) & 0xff;
  }

  function bytesToEmojisV2(innerPacket) {
    const salt = crypto.getRandomValues(new Uint8Array(1))[0];
    let out = EMOJI_ALPHABET_256[salt];
    for (let i = 0; i < innerPacket.length; i++) {
      out += EMOJI_ALPHABET_256[innerPacket[i] ^ whitenMask(salt, i)];
    }
    return out;
  }

  function extractEmojiV2Bytes(text) {
    const bytes = [];
    for (const ch of text) {
      if (EMOJI_TO_BYTE_V2.has(ch)) {
        bytes.push(EMOJI_TO_BYTE_V2.get(ch));
      }
    }
    return new Uint8Array(bytes);
  }

  function unmaskEmojiV2(rawBytes) {
    if (rawBytes.length < 1 + HEADER_BYTES_V2) return null;
    const salt = rawBytes[0];
    const unmasked = new Uint8Array(rawBytes.length - 1);
    for (let i = 0; i < unmasked.length; i++) {
      unmasked[i] = rawBytes[i + 1] ^ whitenMask(salt, i);
    }
    return unmasked;
  }

  function parseHeaderV2(bytes) {
    if (!bytes || bytes.length < HEADER_BYTES_V2) return null;
    for (let i = 0; i < 4; i++) {
      if (bytes[i] !== MAGIC_EMOJI_V2[i]) return null;
    }
    const version = bytes[4];
    if (version !== VERSION_V2) {
      throw new Error(`Unsupported ESG2 version: ${version}.`);
    }
    const flags = bytes[5];
    const isEncrypted = (flags & FLAG_ENCRYPTED) !== 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const payloadLength = view.getUint16(6, false);
    return { version, isEncrypted, payloadLength };
  }

  function extractEmojiV1Tokens(text) {
    const tokens = [];
    for (const ch of text) {
      if (EMOJI_TO_NIBBLE_V1.has(ch)) {
        tokens.push(ch);
      }
    }
    return tokens;
  }

  function emojisV1ToBytes(tokens) {
    const byteCount = Math.floor(tokens.length / 2);
    const out = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i++) {
      const hi = EMOJI_TO_NIBBLE_V1.get(tokens[i * 2]);
      const lo = EMOJI_TO_NIBBLE_V1.get(tokens[i * 2 + 1]);
      out[i] = (hi << 4) | lo;
    }
    return out;
  }

  function bytesToZeroWidth(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      out += ZW_ALPHABET[(b >> 6) & 0x03];
      out += ZW_ALPHABET[(b >> 4) & 0x03];
      out += ZW_ALPHABET[(b >> 2) & 0x03];
      out += ZW_ALPHABET[b & 0x03];
    }
    return out;
  }

  function extractZeroWidthChars(text) {
    const matches = text.match(ZW_REGEX);
    return matches ? matches.join("") : "";
  }

  function zeroWidthToBytes(zwStr) {
    const byteCount = Math.floor(zwStr.length / 4);
    const out = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i++) {
      const c0 = ZW_TO_BITS.get(zwStr[i * 4]);
      const c1 = ZW_TO_BITS.get(zwStr[i * 4 + 1]);
      const c2 = ZW_TO_BITS.get(zwStr[i * 4 + 2]);
      const c3 = ZW_TO_BITS.get(zwStr[i * 4 + 3]);
      out[i] = (c0 << 6) | (c1 << 4) | (c2 << 2) | c3;
    }
    return out;
  }

  function stripHiddenChars(text) {
    return text.replace(ZW_REGEX, "");
  }

  function visualizeHidden(text) {
    // Replaces contiguous zero-width runs with a compact visible marker for inspection
    return text.replace(
      /[\u200B\u200C\u200D\u2060]+/g,
      (run) => `[[${run.length} hidden chars]]`
    );
  }

  function insertIntoCover(cleanCover, hiddenStream) {
    // Insert right after the first visible grapheme/code point (never at index 0)
    // so leading-char trimming won't strip the payload.
    const chars = Array.from(cleanCover);
    if (chars.length === 1) {
      return chars[0] + hiddenStream;
    }
    return chars[0] + hiddenStream + chars.slice(1).join("");
  }

  function inspectText(stegoText) {
    const input = stegoText || "";

    // 1. Check ESG2 (256-emoji salted)
    const rawV2 = extractEmojiV2Bytes(input);
    const unmaskedV2 = unmaskEmojiV2(rawV2);
    if (unmaskedV2) {
      const h2 = parseHeaderV2(unmaskedV2);
      if (h2) {
        return {
          hasPayload: true,
          method: "emoji",
          header: h2,
          emojiCount: rawV2.length,
          hiddenCharCount: 0,
          visibleLength: Array.from(input).length,
          totalLength: input.length,
          visibleText: input,
        };
      }
    }

    // 2. Check legacy ESG1 (16-emoji)
    const emojiTokens = extractEmojiV1Tokens(input);
    if (emojiTokens.length >= HEADER_BYTES * 2) {
      const emojiHeaderBytes = emojisV1ToBytes(emojiTokens.slice(0, HEADER_BYTES * 2));
      const emojiHeader = parseHeader(emojiHeaderBytes, MAGIC_EMOJI_V1, "ESG1");
      if (emojiHeader) {
        return {
          hasPayload: true,
          method: "emoji",
          header: emojiHeader,
          emojiCount: emojiTokens.length,
          hiddenCharCount: 0,
          visibleLength: Array.from(input).length,
          totalLength: input.length,
          visibleText: input,
        };
      }
    }

    // 3. Check TSG1 (Zero-width Unicode)
    const zw = extractZeroWidthChars(input);
    const visibleText = stripHiddenChars(input);
    if (zw.length >= HEADER_BYTES * 4) {
      const headerBytes = zeroWidthToBytes(zw.slice(0, HEADER_BYTES * 4));
      const header = parseHeader(headerBytes, MAGIC_ZW, "TSG1");
      if (header) {
        return {
          hasPayload: true,
          method: "zw",
          header,
          emojiCount: rawV2.length,
          hiddenCharCount: zw.length,
          visibleLength: visibleText.length,
          totalLength: input.length,
          visibleText,
        };
      }
    }

    return {
      hasPayload: false,
      method: null,
      header: null,
      emojiCount: rawV2.length,
      hiddenCharCount: zw.length,
      visibleLength: visibleText.length,
      totalLength: input.length,
      visibleText,
    };
  }

  const EMOJI_MIN_COUNT = 20;
  const EMOJI_MAX_COUNT = 30;

  function randomEmojiCount() {
    return EMOJI_MIN_COUNT + randomIndex(EMOJI_MAX_COUNT - EMOJI_MIN_COUNT + 1);
  }

  function generateUniqueEmojis(count = randomEmojiCount()) {
    // Fisher-Yates shuffle a copy of the 256-emoji pool using crypto RNG
    // Guaranteeing `count` strictly unique emojis every single time
    const pool = EMOJI_ALPHABET_256.slice();
    for (let i = pool.length - 1; i > pool.length - 1 - count; i--) {
      const j = randomIndex(i + 1);
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    return pool.slice(pool.length - count);
  }

  let lastEmojiLine = "";

  function generateRandomEmojiLine(count = randomEmojiCount()) {
    let line = "";
    for (let attempt = 0; attempt < 5; attempt++) {
      const emojis = generateUniqueEmojis(count);
      line = emojis.join("");
      if (line !== lastEmojiLine) {
        lastEmojiLine = line;
        return { emojis, line };
      }
    }
    const emojis = generateUniqueEmojis(count);
    return { emojis, line: emojis.join("") };
  }

  async function encodeToEmojis(secretText, password = "") {
    if (!secretText || secretText.length === 0) {
      throw new Error("Please enter a secret message to convert into emojis.");
    }

    // Generate a random length (20–30) of strictly unique colorful emojis (fresh every call)
    // and embed the TSG1 packet (supports any message length & AES-256-GCM!)
    // invisibly inside the single-line emoji string.
    const { emojis, line } = generateRandomEmojiLine(randomEmojiCount());
    const res = await encodeText(line, secretText, password);

    return {
      emojiText: res.stegoText,
      visibleEmojiLine: line,
      emojiCount: emojis.length,
      hiddenCharCount: res.hiddenCharCount,
      payloadLength: res.payloadLength,
      isEncrypted: res.isEncrypted,
    };
  }

  // Random 15-word natural cover-sentence pools (each slot holds single words only)
  const WORD_POOLS = [
    ["Today", "Yesterday", "Later", "Soon", "Honestly", "Actually", "Meanwhile", "Usually", "Sometimes", "Earlier", "Always", "Hopefully", "Tonight", "Finally", "Suddenly", "Quietly", "Happily", "Probably", "Clearly", "Luckily"],
    ["Maya", "Liam", "Noah", "Aria", "Zara", "Omar", "Riya", "Alex", "Kian", "Tara", "Devon", "Nora", "Sam", "Elena", "Ravi", "Mina", "Leo", "Asha", "Eli", "Pia"],
    ["found", "shared", "painted", "carried", "spotted", "bought", "saved", "built", "noticed", "borrowed", "checked", "fixed", "picked", "packed", "sent", "wrote", "opened", "kept", "visited", "remembered"],
    ["bright", "quiet", "warm", "silver", "fresh", "tiny", "golden", "wooden", "clean", "calm", "blue", "simple", "soft", "old", "new", "tall", "smooth", "neat", "sweet", "lucky"],
    ["notebook", "lantern", "camera", "jacket", "bottle", "folder", "umbrella", "sketchbook", "packet", "basket", "compass", "ticket", "mug", "letter", "journal", "scarf", "poster", "keychain", "map", "pillow"],
    ["near", "beside", "inside", "behind", "across", "around", "below", "above", "outside", "past"],
    ["the", "our", "that", "this", "their", "your"],
    ["cozy", "sunny", "busy", "green", "crowded", "peaceful", "narrow", "little", "distant", "shady", "open", "modern", "classic", "misty", "corner", "stone", "coastal", "front", "quiet", "warm"],
    ["bakery", "library", "station", "garden", "market", "bridge", "harbor", "cafeteria", "hallway", "museum", "gallery", "office", "terrace", "plaza", "alley", "meadow", "porch", "studio", "campus", "rooftop"],
    ["before", "while", "after", "until", "because", "though", "since", "when", "so", "and"],
    ["everyone", "nobody", "someone", "friends", "visitors", "neighbors", "students", "guests", "travelers", "teammates", "runners", "readers", "artists", "walkers", "colleagues"],
    ["gathered", "arrived", "started", "laughed", "waited", "listened", "chatted", "relaxed", "smiled", "finished", "paused", "walked", "rested", "stayed", "left"],
    ["calmly", "quickly", "slowly", "happily", "quietly", "briefly", "safely", "early", "easily", "politely", "gently", "warmly", "softly", "gladly", "freely"],
    ["around", "before", "until", "toward", "during", "near", "by", "for", "after", "about"],
    ["noon", "sunset", "dusk", "dawn", "midnight", "evening", "morning", "lunch", "dinner", "break", "Monday", "Friday", "Sunday", "winter", "summer"],
  ];

  let lastRandomCover = "";

  function randomIndex(max) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
  }

  function generateRandomCoverText() {
    let sentence = "";
    for (let attempt = 0; attempt < 5; attempt++) {
      const words = WORD_POOLS.map((pool) => pool[randomIndex(pool.length)]);
      sentence = `${words.join(" ")}.`;
      if (sentence !== lastRandomCover) {
        lastRandomCover = sentence;
        return sentence;
      }
    }
    return sentence;
  }

  async function encodeInRandomText(secretText, password = "") {
    if (!secretText || secretText.length === 0) {
      throw new Error("Please enter a secret message to hide.");
    }
    const cover = generateRandomCoverText();
    const res = await encodeText(cover, secretText, password);
    return {
      ...res,
      coverText: cover,
      wordCount: cover.trim().split(/\s+/).length,
    };
  }

  async function encodeText(coverText, secretText, password = "") {
    const cleanCover = stripHiddenChars(coverText || "");
    if (cleanCover.trim().length === 0) {
      throw new Error("Please enter at least one visible character of cover text.");
    }
    if (!secretText || secretText.length === 0) {
      throw new Error("Please enter a secret message to hide.");
    }

    const plainBytes = textEncoder.encode(secretText);
    const isEncrypted = Boolean(password && password.length > 0);
    const payloadBytes = isEncrypted
      ? await encryptPayload(plainBytes, password)
      : plainBytes;

    const header = buildHeader({
      isEncrypted,
      payloadLength: payloadBytes.length,
    }, MAGIC_ZW);

    const packet = new Uint8Array(HEADER_BYTES + payloadBytes.length);
    packet.set(header, 0);
    packet.set(payloadBytes, HEADER_BYTES);

    const hiddenStream = bytesToZeroWidth(packet);
    const stegoText = insertIntoCover(cleanCover, hiddenStream);

    return {
      stegoText,
      visibleLength: cleanCover.length,
      hiddenCharCount: hiddenStream.length,
      totalLength: stegoText.length,
      payloadLength: payloadBytes.length,
      isEncrypted,
    };
  }

  async function decodeText(stegoText, password = "") {
    const input = stegoText || "";

    // 1. Auto-detect ESG2 (256-emoji salted)
    const rawV2 = extractEmojiV2Bytes(input);
    const unmaskedV2 = unmaskEmojiV2(rawV2);
    if (unmaskedV2) {
      const h2 = parseHeaderV2(unmaskedV2);
      if (h2) {
        const expectedTotal = HEADER_BYTES_V2 + h2.payloadLength;
        if (unmaskedV2.length < expectedTotal) {
          throw new Error(
            `Emoji payload appears truncated (${unmaskedV2.length - HEADER_BYTES_V2} of ${h2.payloadLength} bytes found).`
          );
        }
        const payloadBytes = unmaskedV2.slice(HEADER_BYTES_V2, expectedTotal);
        let plainBytes = payloadBytes;
        if (h2.isEncrypted) {
          if (!password) {
            throw new Error("This emoji message is encrypted. Please enter the password.");
          }
          plainBytes = await decryptPayload(payloadBytes, password);
        }
        let secretText;
        try {
          secretText = textDecoder.decode(plainBytes);
        } catch {
          throw new Error("Decoded bytes are not valid UTF-8 text.");
        }
        return {
          secretText,
          method: "emoji",
          header: h2,
          emojiCount: 1 + expectedTotal,
          hiddenCharCount: 0,
        };
      }
    }

    // 2. Auto-detect legacy ESG1 (16-emoji)
    const emojiTokens = extractEmojiV1Tokens(input);
    if (emojiTokens.length >= HEADER_BYTES * 2) {
      const emojiBytes = emojisV1ToBytes(emojiTokens);
      const emojiHeader = parseHeader(emojiBytes.slice(0, HEADER_BYTES), MAGIC_EMOJI_V1, "ESG1");
      if (emojiHeader) {
        const expectedTotal = HEADER_BYTES + emojiHeader.payloadLength;
        if (emojiBytes.length < expectedTotal) {
          throw new Error(
            `Emoji payload appears truncated (${emojiBytes.length - HEADER_BYTES} of ${emojiHeader.payloadLength} bytes found).`
          );
        }
        const payloadBytes = emojiBytes.slice(HEADER_BYTES, expectedTotal);
        let plainBytes = payloadBytes;
        if (emojiHeader.isEncrypted) {
          if (!password) {
            throw new Error("This emoji message is encrypted. Please enter the password.");
          }
          plainBytes = await decryptPayload(payloadBytes, password);
        }
        let secretText;
        try {
          secretText = textDecoder.decode(plainBytes);
        } catch {
          throw new Error("Decoded bytes are not valid UTF-8 text.");
        }
        return {
          secretText,
          method: "emoji",
          header: emojiHeader,
          emojiCount: expectedTotal * 2,
          hiddenCharCount: 0,
        };
      }
    }

    // 3. Fall back to Zero-Width Unicode (TSG1)
    const zw = extractZeroWidthChars(input);
    if (zw.length < HEADER_BYTES * 4) {
      throw new Error("No hidden TSG1 (invisible) or ESG2/ESG1 (emoji) message found.");
    }

    const allBytes = zeroWidthToBytes(zw);
    const header = parseHeader(allBytes.slice(0, HEADER_BYTES), MAGIC_ZW, "TSG1");
    if (!header) {
      throw new Error("No valid TSG1 or ESG2/ESG1 header found in the pasted text.");
    }

    const expectedTotal = HEADER_BYTES + header.payloadLength;
    if (allBytes.length < expectedTotal) {
      throw new Error(
        `Hidden payload appears truncated (${allBytes.length - HEADER_BYTES} of ${header.payloadLength} bytes found).`
      );
    }

    const payloadBytes = allBytes.slice(HEADER_BYTES, expectedTotal);
    let plainBytes = payloadBytes;
    if (header.isEncrypted) {
      if (!password) {
        throw new Error("This hidden message is encrypted. Please enter the password.");
      }
      plainBytes = await decryptPayload(payloadBytes, password);
    }

    let secretText;
    try {
      secretText = textDecoder.decode(plainBytes);
    } catch {
      throw new Error("Decoded bytes are not valid UTF-8 text.");
    }

    return {
      secretText,
      method: "zw",
      header,
      emojiCount: 0,
      hiddenCharCount: expectedTotal * 4,
    };
  }

  globalThis.TextStegEngine = {
    HEADER_BYTES,
    ENCRYPTION_OVERHEAD,
    ZW_ALPHABET,
    EMOJI_ALPHABET: EMOJI_ALPHABET_256,
    generateRandomCoverText,
    generateUniqueEmojis,
    encodeInRandomText,
    encodeText,
    encodeToEmojis,
    decodeText,
    inspectText,
    stripHiddenChars,
    visualizeHidden,
  };
})();
