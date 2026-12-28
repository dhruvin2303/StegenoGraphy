/**
 * StegLab — Image Steganography Core Engine
 *
 * Binary packet format ("STG1"):
 * - Fixed 10-byte header encoded at 1 LSB/channel in RGB channels 0..79
 *   (padded to 81 channels = pixels 0..26, alpha preserved at 255):
 *     [0..3]  ASCII magic "STG1"
 *     [4]     Version byte (0x01)
 *     [5]     Flags byte:
 *               bit 0 (0x01): isEncrypted (AES-256-GCM via PBKDF2-SHA256)
 *               bit 1 (0x02): isFile (payload starts with uint16be nameLen + utf8 name)
 *               bits 2..3 (0x0C): lsbDepth code (0 => 1-bit, 1 => 2-bit, 2 => 4-bit)
 *     [6..9]  uint32be payloadLength (bytes following header)
 *
 * - Payload starts at RGB channel 81 (pixel 27) encoded at lsbDepth bits/channel (MSB-first).
 *   When encrypted, payload bytes are:
 *     [salt: 16 bytes][iv: 12 bytes][AES-256-GCM ciphertext + 16-byte tag]
 */
(() => {
  const MAGIC = new Uint8Array([0x53, 0x54, 0x47, 0x31]); // "STG1"
  const VERSION = 0x01;
  const HEADER_BYTES = 10;
  const HEADER_BITS = HEADER_BYTES * 8; // 80
  const HEADER_CHANNELS = 81; // 27 RGB pixels

  const FLAG_ENCRYPTED = 0x01;
  const FLAG_FILE = 0x02;
  const FLAG_DEPTH_MASK = 0x0c;

  const SALT_BYTES = 16;
  const IV_BYTES = 12;
  const TAG_BYTES = 16;
  const ENCRYPTION_OVERHEAD = SALT_BYTES + IV_BYTES + TAG_BYTES; // 44 bytes
  const PBKDF2_ITERATIONS = 100000;

  const VALID_DEPTHS = [1, 2, 4];

  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder("utf-8", { fatal: true });

  function depthToCode(depth) {
    if (depth === 1) return 0;
    if (depth === 2) return 1;
    if (depth === 4) return 2;
    throw new Error(`Unsupported LSB depth: ${depth}. Use 1, 2, or 4.`);
  }

  function codeToDepth(code) {
    if (code === 0) return 1;
    if (code === 1) return 2;
    if (code === 2) return 4;
    throw new Error(`Corrupted or unsupported LSB depth code: ${code}.`);
  }

  /**
   * Convert RGBA pixel buffer channel index (0, 1, 2, 3, 4, 5...)
   * where logical RGB channel index c maps to data index:
   *   Math.floor(c / 3) * 4 + (c % 3)
   */
  function rgbOffset(channelIdx) {
    return Math.floor(channelIdx / 3) * 4 + (channelIdx % 3);
  }

  function calculateCapacityBytes(width, height, lsbDepth = 1) {
    if (!VALID_DEPTHS.includes(lsbDepth)) {
      throw new Error(`Invalid LSB depth: ${lsbDepth}`);
    }
    const totalChannels = width * height * 3;
    const usableChannels = Math.max(0, totalChannels - HEADER_CHANNELS);
    return Math.floor((usableChannels * lsbDepth) / 8);
  }

  function buildHeader({ isEncrypted, isFile, lsbDepth, payloadLength }) {
    const header = new Uint8Array(HEADER_BYTES);
    header.set(MAGIC, 0);
    header[4] = VERSION;
    let flags = depthToCode(lsbDepth) << 2;
    if (isEncrypted) flags |= FLAG_ENCRYPTED;
    if (isFile) flags |= FLAG_FILE;
    header[5] = flags;
    const view = new DataView(header.buffer);
    view.setUint32(6, payloadLength, false); // big-endian
    return header;
  }

  function parseHeader(header) {
    if (header.length < HEADER_BYTES) {
      return null;
    }
    for (let i = 0; i < 4; i++) {
      if (header[i] !== MAGIC[i]) {
        return null;
      }
    }
    const version = header[4];
    if (version !== VERSION) {
      throw new Error(`Unsupported STG1 version: ${version}.`);
    }
    const flags = header[5];
    const isEncrypted = (flags & FLAG_ENCRYPTED) !== 0;
    const isFile = (flags & FLAG_FILE) !== 0;
    const lsbDepth = codeToDepth((flags & FLAG_DEPTH_MASK) >> 2);
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    const payloadLength = view.getUint32(6, false);
    return { version, isEncrypted, isFile, lsbDepth, payloadLength };
  }

  function writeBytesToChannels(data, bytes, startChannel, bitsPerChannel) {
    const mask = (1 << bitsPerChannel) - 1;
    const clearMask = 0xff ^ mask;
    let channelIdx = startChannel;
    let bitBuffer = 0;
    let bitsInBuffer = 0;

    for (let i = 0; i < bytes.length; i++) {
      bitBuffer = (bitBuffer << 8) | bytes[i];
      bitsInBuffer += 8;

      while (bitsInBuffer >= bitsPerChannel) {
        bitsInBuffer -= bitsPerChannel;
        const chunk = (bitBuffer >> bitsInBuffer) & mask;
        const off = rgbOffset(channelIdx++);
        data[off] = (data[off] & clearMask) | chunk;
      }
      bitBuffer &= (1 << bitsInBuffer) - 1;
    }

    if (bitsInBuffer > 0) {
      const chunk = (bitBuffer << (bitsPerChannel - bitsInBuffer)) & mask;
      const off = rgbOffset(channelIdx++);
      data[off] = (data[off] & clearMask) | chunk;
    }

    return channelIdx;
  }

  function readBytesFromChannels(data, byteCount, startChannel, bitsPerChannel) {
    const mask = (1 << bitsPerChannel) - 1;
    const out = new Uint8Array(byteCount);
    let channelIdx = startChannel;
    let bitBuffer = 0;
    let bitsInBuffer = 0;
    let outIdx = 0;

    while (outIdx < byteCount) {
      const off = rgbOffset(channelIdx++);
      if (off >= data.length) {
        throw new Error("Image ended unexpectedly while reading hidden data.");
      }
      bitBuffer = (bitBuffer << bitsPerChannel) | (data[off] & mask);
      bitsInBuffer += bitsPerChannel;

      while (bitsInBuffer >= 8 && outIdx < byteCount) {
        bitsInBuffer -= 8;
        out[outIdx++] = (bitBuffer >> bitsInBuffer) & 0xff;
      }
      bitBuffer &= (1 << bitsInBuffer) - 1;
    }

    return out;
  }

  async function deriveAesKey(password, salt, usages) {
    if (!globalThis.crypto || !globalThis.crypto.subtle) {
      throw new Error(
        "Web Crypto API is unavailable in this browser context. Open via localhost or HTTPS for AES-256-GCM encryption."
      );
    }
    const baseKey = await crypto.subtle.importKey(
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
      baseKey,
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
      throw new Error("Encrypted payload is truncated or corrupted.");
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
      throw new Error("Decryption failed. Incorrect password or corrupted stego image.");
    }
  }

  function packFilePayload(filename, fileBytes) {
    const nameBytes = textEncoder.encode(filename || "secret.bin");
    if (nameBytes.length > 65535) {
      throw new Error("Filename is too long (max 65535 UTF-8 bytes).");
    }
    const packed = new Uint8Array(2 + nameBytes.length + fileBytes.length);
    const view = new DataView(packed.buffer);
    view.setUint16(0, nameBytes.length, false);
    packed.set(nameBytes, 2);
    packed.set(fileBytes, 2 + nameBytes.length);
    return packed;
  }

  function unpackFilePayload(packed) {
    if (packed.length < 2) {
      throw new Error("Corrupted file payload (missing filename header).");
    }
    const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
    const nameLen = view.getUint16(0, false);
    if (2 + nameLen > packed.length) {
      throw new Error("Corrupted file payload (truncated filename).");
    }
    const filename = textDecoder.decode(packed.slice(2, 2 + nameLen));
    const fileBytes = packed.slice(2 + nameLen);
    return { filename, fileBytes };
  }

  function computeMetrics(originalImageData, stegoImageData) {
    const orig = originalImageData.data;
    const stego = stegoImageData.data;
    const pixelCount = originalImageData.width * originalImageData.height;
    let sumSqErr = 0;
    let changedPixels = 0;
    let changedChannels = 0;
    let maxDiff = 0;

    for (let i = 0; i < orig.length; i += 4) {
      let pxChanged = false;
      for (let c = 0; c < 3; c++) {
        const diff = Math.abs(orig[i + c] - stego[i + c]);
        if (diff > 0) {
          pxChanged = true;
          changedChannels++;
          sumSqErr += diff * diff;
          if (diff > maxDiff) maxDiff = diff;
        }
      }
      if (pxChanged) changedPixels++;
    }

    const mse = sumSqErr / (pixelCount * 3);
    const psnr = mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
    return {
      mse,
      psnr,
      maxDiff,
      changedPixels,
      changedChannels,
      totalPixels: pixelCount,
      changedPixelsPct: (changedPixels / pixelCount) * 100,
    };
  }

  /**
   * Encode text or file bytes into a copy of coverImageData.
   */
  async function encode(coverImageData, options) {
    const {
      mode = "text",
      text = "",
      filename = "",
      fileBytes = null,
      lsbDepth = 1,
      password = "",
    } = options;

    if (!VALID_DEPTHS.includes(lsbDepth)) {
      throw new Error(`Invalid LSB depth: ${lsbDepth}`);
    }

    const isFile = mode === "file";
    let plainBytes;
    if (isFile) {
      if (!(fileBytes instanceof Uint8Array)) {
        throw new Error("Please select a secret file to hide.");
      }
      plainBytes = packFilePayload(filename, fileBytes);
    } else {
      plainBytes = textEncoder.encode(text);
      if (plainBytes.length === 0) {
        throw new Error("Please enter a secret message to hide.");
      }
    }

    const isEncrypted = password.length > 0;
    const payloadBytes = isEncrypted
      ? await encryptPayload(plainBytes, password)
      : plainBytes;

    const capacityBytes = calculateCapacityBytes(
      coverImageData.width,
      coverImageData.height,
      lsbDepth
    );
    if (payloadBytes.length > capacityBytes) {
      throw new Error(
        `Payload is too large (${formatBytes(payloadBytes.length)}) for this image at ${lsbDepth}-bit LSB (capacity: ${formatBytes(capacityBytes)}). Use a larger image, higher bit depth, or smaller payload.`
      );
    }

    const header = buildHeader({
      isEncrypted,
      isFile,
      lsbDepth,
      payloadLength: payloadBytes.length,
    });

    const stegoData = new Uint8ClampedArray(coverImageData.data);
    // Ensure opaque alpha so PNG serialization never premultiplies RGB LSBs
    for (let i = 3; i < stegoData.length; i += 4) {
      stegoData[i] = 255;
    }

    writeBytesToChannels(stegoData, header, 0, 1);
    writeBytesToChannels(stegoData, payloadBytes, HEADER_CHANNELS, lsbDepth);

    const stegoImageData = new ImageData(
      stegoData,
      coverImageData.width,
      coverImageData.height
    );
    const metrics = computeMetrics(coverImageData, stegoImageData);

    return {
      stegoImageData,
      metrics,
      info: {
        isEncrypted,
        isFile,
        lsbDepth,
        plainBytesLength: plainBytes.length,
        payloadLength: payloadBytes.length,
        capacityBytes,
        capacityUsedPct: (payloadBytes.length / capacityBytes) * 100,
      },
    };
  }

  /**
   * Inspect imageData header without decrypting payload.
   */
  function inspectHeader(imageData) {
    const totalChannels = imageData.width * imageData.height * 3;
    if (totalChannels < HEADER_CHANNELS) {
      return null;
    }
    const headerBytes = readBytesFromChannels(imageData.data, HEADER_BYTES, 0, 1);
    const parsed = parseHeader(headerBytes);
    if (!parsed) return null;

    const capacity = calculateCapacityBytes(
      imageData.width,
      imageData.height,
      parsed.lsbDepth
    );
    if (parsed.payloadLength > capacity) {
      throw new Error("Header found, but payload length exceeds image capacity (image may be resized or recompressed).");
    }
    return parsed;
  }

  /**
   * Decode hidden data from stegoImageData.
   */
  async function decode(stegoImageData, password = "") {
    const header = inspectHeader(stegoImageData);
    if (!header) {
      throw new Error(
        "No valid STG1 steganography header found. Ensure this is an uncompressed PNG created with StegLab."
      );
    }

    const rawPayload = readBytesFromChannels(
      stegoImageData.data,
      header.payloadLength,
      HEADER_CHANNELS,
      header.lsbDepth
    );

    let plainBytes = rawPayload;
    if (header.isEncrypted) {
      if (!password) {
        const err = new Error("This image contains an AES-256-GCM encrypted payload. Enter the password to decrypt it.");
        err.code = "PASSWORD_REQUIRED";
        err.header = header;
        throw err;
      }
      plainBytes = await decryptPayload(rawPayload, password);
    }

    if (header.isFile) {
      const { filename, fileBytes } = unpackFilePayload(plainBytes);
      return {
        header,
        mode: "file",
        filename,
        fileBytes,
      };
    }

    let text;
    try {
      text = textDecoder.decode(plainBytes);
    } catch {
      throw new Error("Extracted bytes are not valid UTF-8 text. The image may be corrupted.");
    }
    return {
      header,
      mode: "text",
      text,
    };
  }

  /**
   * Generate an amplified RGB difference heatmap between two ImageData objects.
   */
  function buildDiffMap(origImageData, stegoImageData, amplification = 32) {
    const w = origImageData.width;
    const h = origImageData.height;
    const orig = origImageData.data;
    const stego = stegoImageData.data;
    const out = new Uint8ClampedArray(orig.length);

    for (let i = 0; i < orig.length; i += 4) {
      const dr = Math.abs(orig[i] - stego[i]);
      const dg = Math.abs(orig[i + 1] - stego[i + 1]);
      const db = Math.abs(orig[i + 2] - stego[i + 2]);
      const total = dr + dg + db;
      if (total === 0) {
        out[i] = 10;
        out[i + 1] = 14;
        out[i + 2] = 24;
      } else {
        out[i] = Math.min(255, Math.max(40, dr * amplification));
        out[i + 1] = Math.min(255, Math.max(40, dg * amplification));
        out[i + 2] = Math.min(255, Math.max(80, db * amplification));
      }
      out[i + 3] = 255;
    }

    return new ImageData(out, w, h);
  }

  /**
   * Extract a single bit plane (0 = LSB .. 7 = MSB) from a chosen channel ("all" | "r" | "g" | "b").
   */
  function buildBitPlane(imageData, bitIndex = 0, channel = "all") {
    const w = imageData.width;
    const h = imageData.height;
    const src = imageData.data;
    const out = new Uint8ClampedArray(src.length);
    const bitMask = 1 << bitIndex;

    for (let i = 0; i < src.length; i += 4) {
      if (channel === "r") {
        const v = (src[i] & bitMask) ? 255 : 0;
        out[i] = v;
        out[i + 1] = Math.round(v * 0.25);
        out[i + 2] = Math.round(v * 0.35);
      } else if (channel === "g") {
        const v = (src[i + 1] & bitMask) ? 255 : 0;
        out[i] = Math.round(v * 0.18);
        out[i + 1] = v;
        out[i + 2] = Math.round(v * 0.45);
      } else if (channel === "b") {
        const v = (src[i + 2] & bitMask) ? 255 : 0;
        out[i] = Math.round(v * 0.22);
        out[i + 1] = Math.round(v * 0.55);
        out[i + 2] = v;
      } else {
        out[i] = (src[i] & bitMask) ? 255 : 0;
        out[i + 1] = (src[i + 1] & bitMask) ? 255 : 0;
        out[i + 2] = (src[i + 2] & bitMask) ? 255 : 0;
      }
      out[i + 3] = 255;
    }

    return new ImageData(out, w, h);
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  globalThis.StegEngine = {
    HEADER_BYTES,
    HEADER_CHANNELS,
    ENCRYPTION_OVERHEAD,
    calculateCapacityBytes,
    encode,
    decode,
    inspectHeader,
    computeMetrics,
    buildDiffMap,
    buildBitPlane,
    formatBytes,
  };
})();
