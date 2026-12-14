function readVint(buffer, offset, isSize = false) {
  if (offset >= buffer.length) throw new Error('Invalid WebM element.');
  const first = buffer[offset];
  let marker = 0x80;
  let width = 1;
  while (width <= 8 && (first & marker) === 0) {
    marker >>= 1;
    width++;
  }
  if (width > 8 || offset + width > buffer.length) throw new Error('Invalid WebM element.');

  let value = isSize ? first & (marker - 1) : first;
  for (let index = 1; index < width; index++) value = value * 256 + buffer[offset + index];
  const unknown = isSize
    && (first & (marker - 1)) === marker - 1
    && buffer.subarray(offset + 1, offset + width).every(byte => byte === 0xff);
  if (!unknown && !Number.isSafeInteger(value)) throw new Error('WebM element is too large.');
  return { value, width, unknown };
}

function readElement(buffer, offset, limit) {
  const id = readVint(buffer, offset);
  const size = readVint(buffer, offset + id.width, true);
  const dataOffset = offset + id.width + size.width;
  const end = size.unknown ? limit : dataOffset + size.value;
  if (dataOffset > limit || end > limit) throw new Error('Invalid WebM element size.');
  return {
    id: id.value,
    offset,
    idWidth: id.width,
    sizeWidth: size.width,
    size: size.value,
    unknownSize: size.unknown,
    dataOffset,
    end,
  };
}

function findChild(buffer, start, end, id) {
  for (let offset = start; offset < end;) {
    const element = readElement(buffer, offset, end);
    if (element.id === id) return element;
    if (element.end <= offset) throw new Error('Invalid WebM element sequence.');
    offset = element.end;
  }
  return null;
}

function encodeSize(size, minimumWidth = 1) {
  let width = minimumWidth;
  while (width <= 8 && size > (2 ** (7 * width)) - 2) width++;
  if (width > 8 || !Number.isSafeInteger(size) || size < 0) {
    throw new Error('WebM element is too large to update.');
  }
  let value = size + (2 ** (7 * width));
  const bytes = Buffer.alloc(width);
  for (let index = width - 1; index >= 0; index--) {
    bytes[index] = value & 0xff;
    value = Math.floor(value / 256);
  }
  return bytes;
}

function unsignedValue(buffer) {
  let value = 0;
  for (const byte of buffer) value = value * 256 + byte;
  if (!Number.isSafeInteger(value)) throw new Error('Invalid WebM timecode scale.');
  return value;
}

export function fixWebmDuration(buffer, durationMs) {
  if (!Buffer.isBuffer(buffer) || !Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error('A valid WebM recording and duration are required.');
  }

  let segment = null;
  for (let offset = 0; offset < buffer.length;) {
    const element = readElement(buffer, offset, buffer.length);
    if (element.id === 0x18538067) {
      segment = element;
      break;
    }
    if (element.end <= offset) throw new Error('Invalid WebM element sequence.');
    offset = element.end;
  }
  if (!segment) throw new Error('The WebM recording has no Segment element.');

  const info = findChild(buffer, segment.dataOffset, segment.end, 0x1549a966);
  if (!info) throw new Error('The WebM recording has no Info element.');

  let timecodeScale = 1000000;
  let duration = null;
  for (let offset = info.dataOffset; offset < info.end;) {
    const element = readElement(buffer, offset, info.end);
    if (element.id === 0x2ad7b1) {
      timecodeScale = unsignedValue(buffer.subarray(element.dataOffset, element.end));
    } else if (element.id === 0x4489) {
      duration = element;
    }
    if (element.end <= offset) throw new Error('Invalid WebM Info element sequence.');
    offset = element.end;
  }
  if (!timecodeScale) throw new Error('The WebM recording has an invalid timecode scale.');

  const value = (durationMs * 1000000) / timecodeScale;
  const updated = Buffer.from(buffer);
  if (duration) {
    const size = duration.end - duration.dataOffset;
    if (size === 4) updated.writeFloatBE(value, duration.dataOffset);
    else if (size === 8) updated.writeDoubleBE(value, duration.dataOffset);
    else throw new Error('The WebM recording has an invalid Duration element.');
    return updated;
  }

  const durationPayload = Buffer.alloc(8);
  durationPayload.writeDoubleBE(value);
  const durationElement = Buffer.concat([
    Buffer.from([0x44, 0x89, 0x88]),
    durationPayload,
  ]);
  const infoBody = Buffer.concat([
    buffer.subarray(info.dataOffset, info.end),
    durationElement,
  ]);
  const infoHeader = Buffer.concat([
    buffer.subarray(info.offset, info.offset + info.idWidth),
    encodeSize(infoBody.length, info.sizeWidth),
  ]);
  const updatedInfo = Buffer.concat([infoHeader, infoBody]);
  const sizeChange = updatedInfo.length - (info.end - info.offset);
  let segmentHeader;
  if (segment.unknownSize) {
    segmentHeader = buffer.subarray(segment.offset, segment.dataOffset);
  } else {
    segmentHeader = Buffer.concat([
      buffer.subarray(segment.offset, segment.offset + segment.idWidth),
      encodeSize(segment.size + sizeChange, segment.sizeWidth),
    ]);
  }

  return Buffer.concat([
    buffer.subarray(0, segment.offset),
    segmentHeader,
    buffer.subarray(segment.dataOffset, info.offset),
    updatedInfo,
    buffer.subarray(info.end),
  ]);
}
