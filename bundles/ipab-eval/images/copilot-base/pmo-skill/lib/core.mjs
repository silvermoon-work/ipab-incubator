// Built by src/build.mjs — self-contained zero-runtime-dependency PMO core (includes ipfs-unixfs-importer).
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var __export = (target, all) => {
  for (var name5 in all)
    __defProp(target, name5, { get: all[name5], enumerable: true });
};
var __copyProps = (to, from5, except, desc) => {
  if (from5 && typeof from5 === "object" || typeof from5 === "function") {
    for (let key of __getOwnPropNames(from5))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from5[key], enumerable: !(desc = __getOwnPropDesc(from5, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// node_modules/.pnpm/sparse-array@1.3.2/node_modules/sparse-array/index.js
var require_sparse_array = __commonJS({
  "node_modules/.pnpm/sparse-array@1.3.2/node_modules/sparse-array/index.js"(exports, module) {
    "use strict";
    var BITS_PER_BYTE = 7;
    module.exports = class SparseArray {
      constructor() {
        this._bitArrays = [];
        this._data = [];
        this._length = 0;
        this._changedLength = false;
        this._changedData = false;
      }
      set(index, value) {
        let pos = this._internalPositionFor(index, false);
        if (value === void 0) {
          if (pos !== -1) {
            this._unsetInternalPos(pos);
            this._unsetBit(index);
            this._changedLength = true;
            this._changedData = true;
          }
        } else {
          let needsSort = false;
          if (pos === -1) {
            pos = this._data.length;
            this._setBit(index);
            this._changedData = true;
          } else {
            needsSort = true;
          }
          this._setInternalPos(pos, index, value, needsSort);
          this._changedLength = true;
        }
      }
      unset(index) {
        this.set(index, void 0);
      }
      get(index) {
        this._sortData();
        const pos = this._internalPositionFor(index, true);
        if (pos === -1) {
          return void 0;
        }
        return this._data[pos][1];
      }
      push(value) {
        this.set(this.length, value);
        return this.length;
      }
      get length() {
        this._sortData();
        if (this._changedLength) {
          const last = this._data[this._data.length - 1];
          this._length = last ? last[0] + 1 : 0;
          this._changedLength = false;
        }
        return this._length;
      }
      forEach(iterator) {
        let i = 0;
        while (i < this.length) {
          iterator(this.get(i), i, this);
          i++;
        }
      }
      map(iterator) {
        let i = 0;
        let mapped = new Array(this.length);
        while (i < this.length) {
          mapped[i] = iterator(this.get(i), i, this);
          i++;
        }
        return mapped;
      }
      reduce(reducer, initialValue) {
        let i = 0;
        let acc = initialValue;
        while (i < this.length) {
          const value = this.get(i);
          acc = reducer(acc, value, i);
          i++;
        }
        return acc;
      }
      find(finder) {
        let i = 0, found, last;
        while (i < this.length && !found) {
          last = this.get(i);
          found = finder(last);
          i++;
        }
        return found ? last : void 0;
      }
      _internalPositionFor(index, noCreate) {
        const bytePos = this._bytePosFor(index, noCreate);
        if (bytePos >= this._bitArrays.length) {
          return -1;
        }
        const byte = this._bitArrays[bytePos];
        const bitPos = index - bytePos * BITS_PER_BYTE;
        const exists2 = (byte & 1 << bitPos) > 0;
        if (!exists2) {
          return -1;
        }
        const previousPopCount = this._bitArrays.slice(0, bytePos).reduce(popCountReduce, 0);
        const mask = ~(4294967295 << bitPos + 1);
        const bytePopCount = popCount(byte & mask);
        const arrayPos = previousPopCount + bytePopCount - 1;
        return arrayPos;
      }
      _bytePosFor(index, noCreate) {
        const bytePos = Math.floor(index / BITS_PER_BYTE);
        const targetLength = bytePos + 1;
        while (!noCreate && this._bitArrays.length < targetLength) {
          this._bitArrays.push(0);
        }
        return bytePos;
      }
      _setBit(index) {
        const bytePos = this._bytePosFor(index, false);
        this._bitArrays[bytePos] |= 1 << index - bytePos * BITS_PER_BYTE;
      }
      _unsetBit(index) {
        const bytePos = this._bytePosFor(index, false);
        this._bitArrays[bytePos] &= ~(1 << index - bytePos * BITS_PER_BYTE);
      }
      _setInternalPos(pos, index, value, needsSort) {
        const data = this._data;
        const elem = [index, value];
        if (needsSort) {
          this._sortData();
          data[pos] = elem;
        } else {
          if (data.length) {
            if (data[data.length - 1][0] >= index) {
              data.push(elem);
            } else if (data[0][0] <= index) {
              data.unshift(elem);
            } else {
              const randomIndex = Math.round(data.length / 2);
              this._data = data.slice(0, randomIndex).concat(elem).concat(data.slice(randomIndex));
            }
          } else {
            this._data.push(elem);
          }
          this._changedData = true;
          this._changedLength = true;
        }
      }
      _unsetInternalPos(pos) {
        this._data.splice(pos, 1);
      }
      _sortData() {
        if (this._changedData) {
          this._data.sort(sortInternal);
        }
        this._changedData = false;
      }
      bitField() {
        const bytes = [];
        let pendingBitsForResultingByte = 8;
        let pendingBitsForNewByte = 0;
        let resultingByte = 0;
        let newByte;
        const pending = this._bitArrays.slice();
        while (pending.length || pendingBitsForNewByte) {
          if (pendingBitsForNewByte === 0) {
            newByte = pending.shift();
            pendingBitsForNewByte = 7;
          }
          const usingBits = Math.min(pendingBitsForNewByte, pendingBitsForResultingByte);
          const mask = ~(255 << usingBits);
          const masked = newByte & mask;
          resultingByte |= masked << 8 - pendingBitsForResultingByte;
          newByte = newByte >>> usingBits;
          pendingBitsForNewByte -= usingBits;
          pendingBitsForResultingByte -= usingBits;
          if (!pendingBitsForResultingByte || !pendingBitsForNewByte && !pending.length) {
            bytes.push(resultingByte);
            resultingByte = 0;
            pendingBitsForResultingByte = 8;
          }
        }
        for (var i = bytes.length - 1; i > 0; i--) {
          const value = bytes[i];
          if (value === 0) {
            bytes.pop();
          } else {
            break;
          }
        }
        return bytes;
      }
      compactArray() {
        this._sortData();
        return this._data.map(valueOnly);
      }
    };
    function popCountReduce(count, byte) {
      return count + popCount(byte);
    }
    function popCount(_v) {
      let v = _v;
      v = v - (v >> 1 & 1431655765);
      v = (v & 858993459) + (v >> 2 & 858993459);
      return (v + (v >> 4) & 252645135) * 16843009 >> 24;
    }
    function sortInternal(a, b) {
      return a[0] - b[0];
    }
    function valueOnly(elem) {
      return elem[1];
    }
  }
});

// src/cid.mjs
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

// node_modules/.pnpm/it-batch@3.0.11/node_modules/it-batch/dist/src/index.js
function isAsyncIterable(thing) {
  return thing[Symbol.asyncIterator] != null;
}
function batch(source, size = 1) {
  size = Number(size);
  if (isAsyncIterable(source)) {
    return (async function* () {
      let things = [];
      if (size < 1) {
        size = 1;
      }
      if (size !== Math.round(size)) {
        throw new Error("Batch size must be an integer");
      }
      for await (const thing of source) {
        things.push(thing);
        while (things.length >= size) {
          yield things.slice(0, size);
          things = things.slice(size);
        }
      }
      while (things.length > 0) {
        yield things.slice(0, size);
        things = things.slice(size);
      }
    })();
  }
  return (function* () {
    let things = [];
    if (size < 1) {
      size = 1;
    }
    if (size !== Math.round(size)) {
      throw new Error("Batch size must be an integer");
    }
    for (const thing of source) {
      things.push(thing);
      while (things.length >= size) {
        yield things.slice(0, size);
        things = things.slice(size);
      }
    }
    while (things.length > 0) {
      yield things.slice(0, size);
      things = things.slice(size);
    }
  })();
}
var src_default = batch;

// node_modules/.pnpm/it-parallel-batch@3.0.11/node_modules/it-parallel-batch/dist/src/index.js
async function* parallelBatch(source, size = 1) {
  for await (const tasks of src_default(source, size)) {
    const things = tasks.map(async (p) => {
      return p().then((value) => ({ ok: true, value }), (err) => ({ ok: false, err }));
    });
    for (let i = 0; i < things.length; i++) {
      const result = await things[i];
      if (result.ok) {
        yield result.value;
      } else {
        throw result.err;
      }
    }
  }
}

// node_modules/.pnpm/uint8arrays@5.1.1/node_modules/uint8arrays/dist/src/alloc.node.js
import { Buffer as Buffer2 } from "node:buffer";

// node_modules/.pnpm/uint8arrays@5.1.1/node_modules/uint8arrays/dist/src/util/as-uint8array.node.js
function asUint8Array(buf) {
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

// node_modules/.pnpm/uint8arrays@5.1.1/node_modules/uint8arrays/dist/src/alloc.node.js
function alloc(size = 0) {
  return asUint8Array(Buffer2.alloc(size));
}
function allocUnsafe(size = 0) {
  return asUint8Array(Buffer2.allocUnsafe(size));
}

// node_modules/.pnpm/uint8arrays@5.1.1/node_modules/uint8arrays/dist/src/concat.node.js
import { Buffer as Buffer3 } from "node:buffer";
function concat(arrays, length4) {
  return asUint8Array(Buffer3.concat(arrays, length4));
}

// node_modules/.pnpm/uint8arrays@5.1.1/node_modules/uint8arrays/dist/src/equals.js
function equals(a, b) {
  if (a === b) {
    return true;
  }
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

// node_modules/.pnpm/uint8arraylist@2.4.9/node_modules/uint8arraylist/dist/src/index.js
var symbol = Symbol.for("@achingbrain/uint8arraylist");
function findBufAndOffset(bufs, index) {
  if (index == null || index < 0) {
    throw new RangeError("index is out of bounds");
  }
  let offset = 0;
  for (const buf of bufs) {
    const bufEnd = offset + buf.byteLength;
    if (index < bufEnd) {
      return {
        buf,
        index: index - offset
      };
    }
    offset = bufEnd;
  }
  throw new RangeError("index is out of bounds");
}
function isUint8ArrayList(value) {
  return Boolean(value?.[symbol]);
}
var Uint8ArrayList = class _Uint8ArrayList {
  bufs;
  length;
  [symbol] = true;
  constructor(...data) {
    this.bufs = [];
    this.length = 0;
    if (data.length > 0) {
      this.appendAll(data);
    }
  }
  *[Symbol.iterator]() {
    yield* this.bufs;
  }
  get byteLength() {
    return this.length;
  }
  /**
   * Add one or more `bufs` to the end of this Uint8ArrayList
   */
  append(...bufs) {
    this.appendAll(bufs);
  }
  /**
   * Add all `bufs` to the end of this Uint8ArrayList
   */
  appendAll(bufs) {
    let length4 = 0;
    for (const buf of bufs) {
      if (buf instanceof Uint8Array) {
        length4 += buf.byteLength;
        this.bufs.push(buf);
      } else if (isUint8ArrayList(buf)) {
        length4 += buf.byteLength;
        for (const chunk of buf.bufs) {
          this.bufs.push(chunk);
        }
      } else {
        throw new Error("Could not append value, must be an Uint8Array or a Uint8ArrayList");
      }
    }
    this.length += length4;
  }
  /**
   * Add one or more `bufs` to the start of this Uint8ArrayList
   */
  prepend(...bufs) {
    this.prependAll(bufs);
  }
  /**
   * Add all `bufs` to the start of this Uint8ArrayList
   */
  prependAll(bufs) {
    let length4 = 0;
    for (const buf of bufs.reverse()) {
      if (buf instanceof Uint8Array) {
        length4 += buf.byteLength;
        this.bufs.unshift(buf);
      } else if (isUint8ArrayList(buf)) {
        length4 += buf.byteLength;
        this.bufs.unshift(...buf.bufs);
      } else {
        throw new Error("Could not prepend value, must be an Uint8Array or a Uint8ArrayList");
      }
    }
    this.length += length4;
  }
  /**
   * Read the value at `index`
   */
  get(index) {
    const res = findBufAndOffset(this.bufs, index);
    return res.buf[res.index];
  }
  /**
   * Set the value at `index` to `value`
   */
  set(index, value) {
    const res = findBufAndOffset(this.bufs, index);
    res.buf[res.index] = value;
  }
  /**
   * Copy bytes from `buf` to the index specified by `offset`
   */
  write(buf, offset = 0) {
    if (buf instanceof Uint8Array) {
      for (let i = 0; i < buf.length; i++) {
        this.set(offset + i, buf[i]);
      }
    } else if (isUint8ArrayList(buf)) {
      for (let i = 0; i < buf.length; i++) {
        this.set(offset + i, buf.get(i));
      }
    } else {
      throw new Error("Could not write value, must be an Uint8Array or a Uint8ArrayList");
    }
  }
  /**
   * Remove bytes from the front of the pool
   */
  consume(bytes) {
    bytes = Math.trunc(bytes);
    if (Number.isNaN(bytes) || bytes <= 0) {
      return;
    }
    if (bytes === this.byteLength) {
      this.bufs = [];
      this.length = 0;
      return;
    }
    while (this.bufs.length > 0) {
      if (bytes >= this.bufs[0].byteLength) {
        bytes -= this.bufs[0].byteLength;
        this.length -= this.bufs[0].byteLength;
        this.bufs.shift();
      } else {
        this.bufs[0] = this.bufs[0].subarray(bytes);
        this.length -= bytes;
        break;
      }
    }
  }
  /**
   * Extracts a section of an array and returns a new array.
   *
   * This is a copy operation as it is with Uint8Arrays and Arrays
   * - note this is different to the behaviour of Node Buffers.
   */
  slice(beginInclusive, endExclusive) {
    const { bufs, length: length4 } = this._subList(beginInclusive, endExclusive);
    return concat(bufs, length4);
  }
  /**
   * Returns a alloc from the given start and end element index.
   *
   * In the best case where the data extracted comes from a single Uint8Array
   * internally this is a no-copy operation otherwise it is a copy operation.
   */
  subarray(beginInclusive, endExclusive) {
    const { bufs, length: length4 } = this._subList(beginInclusive, endExclusive);
    if (bufs.length === 1) {
      return bufs[0];
    }
    return concat(bufs, length4);
  }
  /**
   * Returns a new Uint8ArrayList from the given start and end element index.
   *
   * This is a no-copy operation.
   */
  sublist(beginInclusive, endExclusive) {
    const { bufs, length: length4 } = this._subList(beginInclusive, endExclusive);
    const list = new _Uint8ArrayList();
    list.length = length4;
    list.bufs = bufs;
    return list;
  }
  _subList(beginInclusive, endExclusive) {
    beginInclusive = beginInclusive ?? 0;
    endExclusive = endExclusive ?? this.length;
    if (beginInclusive < 0) {
      beginInclusive = this.length + beginInclusive;
    }
    if (endExclusive < 0) {
      endExclusive = this.length + endExclusive;
    }
    if (beginInclusive < 0 || endExclusive > this.length) {
      throw new RangeError("index is out of bounds");
    }
    if (beginInclusive === endExclusive) {
      return { bufs: [], length: 0 };
    }
    if (beginInclusive === 0 && endExclusive === this.length) {
      return { bufs: [...this.bufs], length: this.length };
    }
    const bufs = [];
    let offset = 0;
    for (let i = 0; i < this.bufs.length; i++) {
      const buf = this.bufs[i];
      const bufStart = offset;
      const bufEnd = bufStart + buf.byteLength;
      offset = bufEnd;
      if (beginInclusive >= bufEnd) {
        continue;
      }
      const sliceStartInBuf = beginInclusive >= bufStart && beginInclusive < bufEnd;
      const sliceEndsInBuf = endExclusive > bufStart && endExclusive <= bufEnd;
      if (sliceStartInBuf && sliceEndsInBuf) {
        if (beginInclusive === bufStart && endExclusive === bufEnd) {
          bufs.push(buf);
          break;
        }
        const start = beginInclusive - bufStart;
        bufs.push(buf.subarray(start, start + (endExclusive - beginInclusive)));
        break;
      }
      if (sliceStartInBuf) {
        if (beginInclusive === 0) {
          bufs.push(buf);
          continue;
        }
        bufs.push(buf.subarray(beginInclusive - bufStart));
        continue;
      }
      if (sliceEndsInBuf) {
        if (endExclusive === bufEnd) {
          bufs.push(buf);
          break;
        }
        bufs.push(buf.subarray(0, endExclusive - bufStart));
        break;
      }
      bufs.push(buf);
    }
    return { bufs, length: endExclusive - beginInclusive };
  }
  indexOf(search, offset = 0) {
    if (!isUint8ArrayList(search) && !(search instanceof Uint8Array)) {
      throw new TypeError('The "value" argument must be a Uint8ArrayList or Uint8Array');
    }
    const needle = search instanceof Uint8Array ? search : search.subarray();
    offset = Number(offset ?? 0);
    if (isNaN(offset)) {
      offset = 0;
    }
    if (offset < 0) {
      offset = this.length + offset;
    }
    if (offset < 0) {
      offset = 0;
    }
    if (search.length === 0) {
      return offset > this.length ? this.length : offset;
    }
    const M = needle.byteLength;
    if (M === 0) {
      throw new TypeError("search must be at least 1 byte long");
    }
    const radix = 256;
    const rightmostPositions = new Int32Array(radix);
    for (let c = 0; c < radix; c++) {
      rightmostPositions[c] = -1;
    }
    for (let j = 0; j < M; j++) {
      rightmostPositions[needle[j]] = j;
    }
    const right = rightmostPositions;
    const lastIndex = this.byteLength - needle.byteLength;
    const lastPatIndex = needle.byteLength - 1;
    let skip;
    for (let i = offset; i <= lastIndex; i += skip) {
      skip = 0;
      for (let j = lastPatIndex; j >= 0; j--) {
        const char = this.get(i + j);
        if (needle[j] !== char) {
          skip = Math.max(1, j - right[char]);
          break;
        }
      }
      if (skip === 0) {
        return i;
      }
    }
    return -1;
  }
  getInt8(byteOffset) {
    const buf = this.subarray(byteOffset, byteOffset + 1);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getInt8(0);
  }
  setInt8(byteOffset, value) {
    const buf = allocUnsafe(1);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setInt8(0, value);
    this.write(buf, byteOffset);
  }
  getInt16(byteOffset, littleEndian) {
    const buf = this.subarray(byteOffset, byteOffset + 2);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getInt16(0, littleEndian);
  }
  setInt16(byteOffset, value, littleEndian) {
    const buf = alloc(2);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setInt16(0, value, littleEndian);
    this.write(buf, byteOffset);
  }
  getInt32(byteOffset, littleEndian) {
    const buf = this.subarray(byteOffset, byteOffset + 4);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getInt32(0, littleEndian);
  }
  setInt32(byteOffset, value, littleEndian) {
    const buf = alloc(4);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setInt32(0, value, littleEndian);
    this.write(buf, byteOffset);
  }
  getBigInt64(byteOffset, littleEndian) {
    const buf = this.subarray(byteOffset, byteOffset + 8);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getBigInt64(0, littleEndian);
  }
  setBigInt64(byteOffset, value, littleEndian) {
    const buf = alloc(8);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setBigInt64(0, value, littleEndian);
    this.write(buf, byteOffset);
  }
  getUint8(byteOffset) {
    const buf = this.subarray(byteOffset, byteOffset + 1);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getUint8(0);
  }
  setUint8(byteOffset, value) {
    const buf = allocUnsafe(1);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setUint8(0, value);
    this.write(buf, byteOffset);
  }
  getUint16(byteOffset, littleEndian) {
    const buf = this.subarray(byteOffset, byteOffset + 2);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getUint16(0, littleEndian);
  }
  setUint16(byteOffset, value, littleEndian) {
    const buf = alloc(2);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setUint16(0, value, littleEndian);
    this.write(buf, byteOffset);
  }
  getUint32(byteOffset, littleEndian) {
    const buf = this.subarray(byteOffset, byteOffset + 4);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getUint32(0, littleEndian);
  }
  setUint32(byteOffset, value, littleEndian) {
    const buf = alloc(4);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setUint32(0, value, littleEndian);
    this.write(buf, byteOffset);
  }
  getBigUint64(byteOffset, littleEndian) {
    const buf = this.subarray(byteOffset, byteOffset + 8);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getBigUint64(0, littleEndian);
  }
  setBigUint64(byteOffset, value, littleEndian) {
    const buf = alloc(8);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setBigUint64(0, value, littleEndian);
    this.write(buf, byteOffset);
  }
  getFloat32(byteOffset, littleEndian) {
    const buf = this.subarray(byteOffset, byteOffset + 4);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getFloat32(0, littleEndian);
  }
  setFloat32(byteOffset, value, littleEndian) {
    const buf = alloc(4);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setFloat32(0, value, littleEndian);
    this.write(buf, byteOffset);
  }
  getFloat64(byteOffset, littleEndian) {
    const buf = this.subarray(byteOffset, byteOffset + 8);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getFloat64(0, littleEndian);
  }
  setFloat64(byteOffset, value, littleEndian) {
    const buf = alloc(8);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    view.setFloat64(0, value, littleEndian);
    this.write(buf, byteOffset);
  }
  equals(other) {
    if (other == null) {
      return false;
    }
    if (!(other instanceof _Uint8ArrayList)) {
      return false;
    }
    if (other.bufs.length !== this.bufs.length) {
      return false;
    }
    for (let i = 0; i < this.bufs.length; i++) {
      if (!equals(this.bufs[i], other.bufs[i])) {
        return false;
      }
    }
    return true;
  }
  /**
   * Create a Uint8ArrayList from a pre-existing list of Uint8Arrays.  Use this
   * method if you know the total size of all the Uint8Arrays ahead of time.
   */
  static fromUint8Arrays(bufs, length4) {
    const list = new _Uint8ArrayList();
    list.bufs = bufs;
    if (length4 == null) {
      length4 = bufs.reduce((acc, curr) => acc + curr.byteLength, 0);
    }
    list.length = length4;
    return list;
  }
};

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/chunker/fixed-size.js
var DEFAULT_CHUNK_SIZE = 262144;
var fixedSize = (options = {}) => {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  return async function* fixedSizeChunker(source) {
    let list = new Uint8ArrayList();
    let currentLength = 0;
    let emitted = false;
    for await (const buffer of source) {
      list.append(buffer);
      currentLength += buffer.length;
      while (currentLength >= chunkSize) {
        yield list.slice(0, chunkSize);
        emitted = true;
        if (chunkSize === list.length) {
          list = new Uint8ArrayList();
          currentLength = 0;
        } else {
          const newBl = new Uint8ArrayList();
          newBl.append(list.sublist(chunkSize));
          list = newBl;
          currentLength -= chunkSize;
        }
      }
    }
    if (!emitted || currentLength > 0) {
      yield list.subarray(0, currentLength);
    }
  };
};

// node_modules/.pnpm/@ipld+dag-pb@4.2.0/node_modules/@ipld/dag-pb/src/index.js
var src_exports = {};
__export(src_exports, {
  code: () => code,
  createLink: () => createLink,
  createNode: () => createNode,
  decode: () => decode5,
  encode: () => encode3,
  name: () => name,
  prepare: () => prepare,
  validate: () => validate
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base32.js
var base32_exports = {};
__export(base32_exports, {
  base32: () => base32,
  base32hex: () => base32hex,
  base32hexpad: () => base32hexpad,
  base32hexpadupper: () => base32hexpadupper,
  base32hexupper: () => base32hexupper,
  base32pad: () => base32pad,
  base32padupper: () => base32padupper,
  base32upper: () => base32upper,
  base32z: () => base32z
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bytes.js
var empty = new Uint8Array(0);
function equals2(aa, bb) {
  if (aa === bb) {
    return true;
  }
  if (aa.byteLength !== bb.byteLength) {
    return false;
  }
  for (let ii = 0; ii < aa.byteLength; ii++) {
    if (aa[ii] !== bb[ii]) {
      return false;
    }
  }
  return true;
}
function coerce(o) {
  if (o instanceof Uint8Array && o.constructor.name === "Uint8Array") {
    return toArrayBufferBackedArray(o);
  }
  if (o instanceof ArrayBuffer) {
    return new Uint8Array(o);
  }
  if (ArrayBuffer.isView(o)) {
    return toArrayBufferBackedArray(new Uint8Array(o.buffer, o.byteOffset, o.byteLength));
  }
  throw new Error("Unknown type, must be binary type");
}
function fromString(str) {
  const output = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    output[i] = str.charCodeAt(i);
  }
  return output;
}
var MAX_ARGUMENTS_LENGTH = 4096;
function toString(b) {
  const len = b.length;
  if (len <= MAX_ARGUMENTS_LENGTH) {
    return String.fromCharCode.apply(String, b);
  }
  let res = "";
  let i = 0;
  while (i < len) {
    res += String.fromCharCode.apply(
      String,
      // @ts-expect-error cannot ordinarily apply a Uint8Array
      b.subarray(i, i += MAX_ARGUMENTS_LENGTH)
    );
  }
  return res;
}
function isByteArrayWithArrayBuffer(b) {
  return b?.buffer instanceof ArrayBuffer;
}
function toArrayBufferBackedArray(b) {
  if (isByteArrayWithArrayBuffer(b)) {
    return b;
  }
  return b.slice();
}

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/vendor/base-x.js
function base(ALPHABET, name5, caseInsensitive) {
  if (ALPHABET.length >= 255) {
    throw new TypeError("Alphabet too long");
  }
  var BASE_MAP = new Uint8Array(256);
  for (var j = 0; j < BASE_MAP.length; j++) {
    BASE_MAP[j] = 255;
  }
  for (var i = 0; i < ALPHABET.length; i++) {
    var x = ALPHABET.charAt(i);
    var xc = x.charCodeAt(0);
    if (BASE_MAP[xc] !== 255) {
      throw new TypeError(x + " is ambiguous");
    }
    BASE_MAP[xc] = i;
    if (caseInsensitive) {
      var xl = x.toLowerCase().charCodeAt(0);
      var xu = x.toUpperCase().charCodeAt(0);
      if (xl !== xc) {
        BASE_MAP[xl] = i;
      }
      if (xu !== xc) {
        BASE_MAP[xu] = i;
      }
    }
  }
  var BASE = ALPHABET.length;
  var LEADER = ALPHABET.charAt(0);
  var FACTOR = Math.log(BASE) / Math.log(256);
  var iFACTOR = Math.log(256) / Math.log(BASE);
  function encode11(source) {
    if (source instanceof Uint8Array)
      ;
    else if (ArrayBuffer.isView(source)) {
      source = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    } else if (Array.isArray(source)) {
      source = Uint8Array.from(source);
    }
    if (!(source instanceof Uint8Array)) {
      throw new TypeError("Expected Uint8Array");
    }
    if (source.length === 0) {
      return "";
    }
    var zeroes = 0;
    var length4 = 0;
    var pbegin = 0;
    var pend = source.length;
    while (pbegin !== pend && source[pbegin] === 0) {
      pbegin++;
      zeroes++;
    }
    var size = (pend - pbegin) * iFACTOR + 1 >>> 0;
    var b58 = new Uint8Array(size);
    while (pbegin !== pend) {
      var carry = source[pbegin];
      var i2 = 0;
      for (var it1 = size - 1; (carry !== 0 || i2 < length4) && it1 !== -1; it1--, i2++) {
        carry += 256 * b58[it1] >>> 0;
        b58[it1] = carry % BASE >>> 0;
        carry = carry / BASE >>> 0;
      }
      if (carry !== 0) {
        throw new Error("Non-zero carry");
      }
      length4 = i2;
      pbegin++;
    }
    var it2 = size - length4;
    while (it2 !== size && b58[it2] === 0) {
      it2++;
    }
    var str = LEADER.repeat(zeroes);
    for (; it2 < size; ++it2) {
      str += ALPHABET.charAt(b58[it2]);
    }
    return str;
  }
  function decodeUnsafe(source) {
    if (typeof source !== "string") {
      throw new TypeError("Expected String");
    }
    if (source.length === 0) {
      return new Uint8Array();
    }
    var psz = 0;
    if (source[psz] === " ") {
      return;
    }
    var zeroes = 0;
    var length4 = 0;
    while (source[psz] === LEADER) {
      zeroes++;
      psz++;
    }
    var size = (source.length - psz) * FACTOR + 1 >>> 0;
    var b256 = new Uint8Array(size);
    while (source[psz]) {
      var charCode = source.charCodeAt(psz);
      if (charCode > 255) {
        return;
      }
      var carry = BASE_MAP[charCode];
      if (carry === 255) {
        return;
      }
      var i2 = 0;
      for (var it3 = size - 1; (carry !== 0 || i2 < length4) && it3 !== -1; it3--, i2++) {
        carry += BASE * b256[it3] >>> 0;
        b256[it3] = carry % 256 >>> 0;
        carry = carry / 256 >>> 0;
      }
      if (carry !== 0) {
        throw new Error("Non-zero carry");
      }
      length4 = i2;
      psz++;
    }
    if (source[psz] === " ") {
      return;
    }
    var it4 = size - length4;
    while (it4 !== size && b256[it4] === 0) {
      it4++;
    }
    var vch = new Uint8Array(zeroes + (size - it4));
    var j2 = zeroes;
    while (it4 !== size) {
      vch[j2++] = b256[it4++];
    }
    return vch;
  }
  function decode13(string3) {
    var buffer = decodeUnsafe(string3);
    if (buffer) {
      return buffer;
    }
    throw new Error(`Non-${name5} character`);
  }
  return {
    encode: encode11,
    decodeUnsafe,
    decode: decode13
  };
}
var src = base;
var _brrp__multiformats_scope_baseX = src;
var base_x_default = _brrp__multiformats_scope_baseX;

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base.js
var Encoder = class {
  name;
  prefix;
  baseEncode;
  constructor(name5, prefix, baseEncode) {
    this.name = name5;
    this.prefix = prefix;
    this.baseEncode = baseEncode;
  }
  encode(bytes) {
    if (bytes instanceof Uint8Array) {
      return `${this.prefix}${this.baseEncode(bytes)}`;
    } else {
      throw Error("Unknown type, must be binary type");
    }
  }
};
var Decoder = class {
  name;
  prefix;
  baseDecode;
  prefixCodePoint;
  constructor(name5, prefix, baseDecode) {
    this.name = name5;
    this.prefix = prefix;
    const prefixCodePoint = prefix.codePointAt(0);
    if (prefixCodePoint === void 0) {
      throw new Error("Invalid prefix character");
    }
    this.prefixCodePoint = prefixCodePoint;
    this.baseDecode = baseDecode;
  }
  decode(text) {
    if (typeof text === "string") {
      if (text.codePointAt(0) !== this.prefixCodePoint) {
        throw Error(`Unable to decode multibase string ${JSON.stringify(text)}, ${this.name} decoder only supports inputs prefixed with ${this.prefix}`);
      }
      return this.baseDecode(text.slice(this.prefix.length));
    } else {
      throw Error("Can only multibase decode strings");
    }
  }
  or(decoder) {
    return or(this, decoder);
  }
};
var ComposedDecoder = class {
  decoders;
  constructor(decoders) {
    this.decoders = decoders;
  }
  or(decoder) {
    return or(this, decoder);
  }
  decode(input) {
    const prefix = input[0];
    const decoder = this.decoders[prefix];
    if (decoder != null) {
      return decoder.decode(input);
    } else {
      throw RangeError(`Unable to decode multibase string ${JSON.stringify(input)}, only inputs prefixed with ${Object.keys(this.decoders)} are supported`);
    }
  }
};
function or(left, right) {
  return new ComposedDecoder({
    ...left.decoders ?? { [left.prefix]: left },
    ...right.decoders ?? { [right.prefix]: right }
  });
}
var Codec = class {
  name;
  prefix;
  baseEncode;
  baseDecode;
  encoder;
  decoder;
  constructor(name5, prefix, baseEncode, baseDecode) {
    this.name = name5;
    this.prefix = prefix;
    this.baseEncode = baseEncode;
    this.baseDecode = baseDecode;
    this.encoder = new Encoder(name5, prefix, baseEncode);
    this.decoder = new Decoder(name5, prefix, baseDecode);
  }
  encode(input) {
    return this.encoder.encode(input);
  }
  decode(input) {
    return this.decoder.decode(input);
  }
};
function from({ name: name5, prefix, encode: encode11, decode: decode13 }) {
  return new Codec(name5, prefix, encode11, decode13);
}
function baseX({ name: name5, prefix, alphabet: alphabet3, caseInsensitive = false }) {
  const { encode: encode11, decode: decode13 } = base_x_default(alphabet3, name5, caseInsensitive);
  return from({
    prefix,
    name: name5,
    encode: encode11,
    decode: (text) => coerce(decode13(text))
  });
}
function decode(string3, alphabetIdx, bitsPerChar, name5) {
  let end = string3.length;
  while (string3[end - 1] === "=") {
    --end;
  }
  const out = new Uint8Array(end * bitsPerChar / 8 | 0);
  let bits = 0;
  let buffer = 0;
  let written = 0;
  for (let i = 0; i < end; ++i) {
    const value = alphabetIdx[string3[i]];
    if (value === void 0) {
      throw new SyntaxError(`Non-${name5} character`);
    }
    buffer = buffer << bitsPerChar | value;
    bits += bitsPerChar;
    if (bits >= 8) {
      bits -= 8;
      out[written++] = 255 & buffer >> bits;
    }
  }
  if (bits >= bitsPerChar || (255 & buffer << 8 - bits) !== 0) {
    throw new SyntaxError("Unexpected end of data");
  }
  return out;
}
function encode(data, alphabet3, bitsPerChar) {
  const pad = alphabet3[alphabet3.length - 1] === "=";
  const mask = (1 << bitsPerChar) - 1;
  let out = "";
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < data.length; ++i) {
    buffer = buffer << 8 | data[i];
    bits += 8;
    while (bits > bitsPerChar) {
      bits -= bitsPerChar;
      out += alphabet3[mask & buffer >> bits];
    }
  }
  if (bits !== 0) {
    out += alphabet3[mask & buffer << bitsPerChar - bits];
  }
  if (pad) {
    while ((out.length * bitsPerChar & 7) !== 0) {
      out += "=";
    }
  }
  return out;
}
function createAlphabetIdx(alphabet3, caseInsensitive) {
  const alphabetIdx = {};
  for (let i = 0; i < alphabet3.length; ++i) {
    if (alphabet3[i] === "=") {
      continue;
    }
    alphabetIdx[alphabet3[i]] = i;
    if (caseInsensitive) {
      const lower = alphabet3[i].toLowerCase();
      const upper = alphabet3[i].toUpperCase();
      if (lower !== alphabet3[i]) {
        alphabetIdx[lower] = i;
      }
      if (upper !== alphabet3[i]) {
        alphabetIdx[upper] = i;
      }
    }
  }
  return alphabetIdx;
}
function rfc4648({ name: name5, prefix, bitsPerChar, alphabet: alphabet3, caseInsensitive = false }) {
  const alphabetIdx = createAlphabetIdx(alphabet3, caseInsensitive);
  return from({
    prefix,
    name: name5,
    encode(input) {
      return encode(input, alphabet3, bitsPerChar);
    },
    decode(input) {
      return decode(input, alphabetIdx, bitsPerChar, name5);
    }
  });
}

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base32.js
var base32 = rfc4648({
  prefix: "b",
  name: "base32",
  alphabet: "abcdefghijklmnopqrstuvwxyz234567",
  bitsPerChar: 5,
  caseInsensitive: true
});
var base32upper = rfc4648({
  prefix: "B",
  name: "base32upper",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",
  bitsPerChar: 5,
  caseInsensitive: true
});
var base32pad = rfc4648({
  prefix: "c",
  name: "base32pad",
  alphabet: "abcdefghijklmnopqrstuvwxyz234567=",
  bitsPerChar: 5,
  caseInsensitive: true
});
var base32padupper = rfc4648({
  prefix: "C",
  name: "base32padupper",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567=",
  bitsPerChar: 5,
  caseInsensitive: true
});
var base32hex = rfc4648({
  prefix: "v",
  name: "base32hex",
  alphabet: "0123456789abcdefghijklmnopqrstuv",
  bitsPerChar: 5,
  caseInsensitive: true
});
var base32hexupper = rfc4648({
  prefix: "V",
  name: "base32hexupper",
  alphabet: "0123456789ABCDEFGHIJKLMNOPQRSTUV",
  bitsPerChar: 5,
  caseInsensitive: true
});
var base32hexpad = rfc4648({
  prefix: "t",
  name: "base32hexpad",
  alphabet: "0123456789abcdefghijklmnopqrstuv=",
  bitsPerChar: 5,
  caseInsensitive: true
});
var base32hexpadupper = rfc4648({
  prefix: "T",
  name: "base32hexpadupper",
  alphabet: "0123456789ABCDEFGHIJKLMNOPQRSTUV=",
  bitsPerChar: 5,
  caseInsensitive: true
});
var base32z = rfc4648({
  prefix: "h",
  name: "base32z",
  alphabet: "ybndrfg8ejkmcpqxot1uwisza345h769",
  bitsPerChar: 5
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base36.js
var base36_exports = {};
__export(base36_exports, {
  base36: () => base36,
  base36upper: () => base36upper
});
var base36 = baseX({
  prefix: "k",
  name: "base36",
  alphabet: "0123456789abcdefghijklmnopqrstuvwxyz",
  caseInsensitive: true
});
var base36upper = baseX({
  prefix: "K",
  name: "base36upper",
  alphabet: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  caseInsensitive: true
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base58.js
var base58_exports = {};
__export(base58_exports, {
  base58btc: () => base58btc,
  base58flickr: () => base58flickr
});
var base58btc = baseX({
  name: "base58btc",
  prefix: "z",
  alphabet: "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
});
var base58flickr = baseX({
  name: "base58flickr",
  prefix: "Z",
  alphabet: "123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ"
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/vendor/varint.js
var encode_1 = encode2;
var MSB = 128;
var REST = 127;
var MSBALL = ~REST;
var INT = Math.pow(2, 31);
function encode2(num, out, offset) {
  out = out || [];
  offset = offset || 0;
  var oldOffset = offset;
  while (num >= INT) {
    out[offset++] = num & 255 | MSB;
    num /= 128;
  }
  while (num & MSBALL) {
    out[offset++] = num & 255 | MSB;
    num >>>= 7;
  }
  out[offset] = num | 0;
  encode2.bytes = offset - oldOffset + 1;
  return out;
}
var decode2 = read;
var MSB$1 = 128;
var REST$1 = 127;
function read(buf, offset) {
  var res = 0, offset = offset || 0, shift = 0, counter = offset, b, l = buf.length;
  do {
    if (counter >= l) {
      read.bytes = 0;
      throw new RangeError("Could not decode varint");
    }
    b = buf[counter++];
    res += shift < 28 ? (b & REST$1) << shift : (b & REST$1) * Math.pow(2, shift);
    shift += 7;
  } while (b >= MSB$1);
  read.bytes = counter - offset;
  return res;
}
var N1 = Math.pow(2, 7);
var N2 = Math.pow(2, 14);
var N3 = Math.pow(2, 21);
var N4 = Math.pow(2, 28);
var N5 = Math.pow(2, 35);
var N6 = Math.pow(2, 42);
var N7 = Math.pow(2, 49);
var N8 = Math.pow(2, 56);
var N9 = Math.pow(2, 63);
var length = function(value) {
  return value < N1 ? 1 : value < N2 ? 2 : value < N3 ? 3 : value < N4 ? 4 : value < N5 ? 5 : value < N6 ? 6 : value < N7 ? 7 : value < N8 ? 8 : value < N9 ? 9 : 10;
};
var varint = {
  encode: encode_1,
  decode: decode2,
  encodingLength: length
};
var _brrp_varint = varint;
var varint_default = _brrp_varint;

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/varint.js
function decode3(data, offset = 0) {
  const code5 = varint_default.decode(data, offset);
  const length4 = varint_default.decode.bytes;
  if (length4 > 9) {
    throw new RangeError("Invalid varint: too long");
  }
  if (length4 > 1 && data[offset + length4 - 1] === 0) {
    throw new RangeError("Invalid varint: not minimally encoded");
  }
  return [code5, length4];
}
function encodeTo(int, target, offset = 0) {
  varint_default.encode(int, target, offset);
  return target;
}
function encodingLength(int) {
  return varint_default.encodingLength(int);
}

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/hashes/digest.js
function create(code5, digest3) {
  const size = digest3.byteLength;
  const sizeOffset = encodingLength(code5);
  const digestOffset = sizeOffset + encodingLength(size);
  const bytes = new Uint8Array(digestOffset + size);
  encodeTo(code5, bytes, 0);
  encodeTo(size, bytes, sizeOffset);
  bytes.set(digest3, digestOffset);
  return new Digest(code5, size, digest3, bytes);
}
function decode4(multihash) {
  const bytes = coerce(multihash);
  const [code5, sizeOffset] = decode3(bytes);
  const [size, digestOffset] = decode3(bytes.subarray(sizeOffset));
  const digest3 = bytes.subarray(sizeOffset + digestOffset);
  if (digest3.byteLength !== size) {
    throw new Error("Incorrect length");
  }
  return new Digest(code5, size, digest3, bytes);
}
function equals3(a, b) {
  if (a === b) {
    return true;
  } else {
    const data = b;
    return a.code === data.code && a.size === data.size && data.bytes instanceof Uint8Array && equals2(a.bytes, data.bytes);
  }
}
var Digest = class {
  code;
  size;
  digest;
  bytes;
  /**
   * Creates a multihash digest.
   */
  constructor(code5, size, digest3, bytes) {
    this.code = code5;
    this.size = size;
    this.digest = toArrayBufferBackedArray(digest3);
    this.bytes = toArrayBufferBackedArray(bytes);
  }
};

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/cid.js
function format(link, base3) {
  const { bytes, version } = link;
  switch (version) {
    case 0:
      return toStringV0(bytes, baseCache(link), base3 ?? base58btc.encoder);
    default:
      return toStringV1(bytes, baseCache(link), base3 ?? base32.encoder);
  }
}
var cache = /* @__PURE__ */ new WeakMap();
function baseCache(cid) {
  const baseCache3 = cache.get(cid);
  if (baseCache3 == null) {
    const baseCache4 = /* @__PURE__ */ new Map();
    cache.set(cid, baseCache4);
    return baseCache4;
  }
  return baseCache3;
}
var CID = class _CID {
  code;
  version;
  multihash;
  bytes;
  "/";
  /**
   * @param version - Version of the CID
   * @param code - Code of the codec content is encoded in, see https://github.com/multiformats/multicodec/blob/master/table.csv
   * @param multihash - (Multi)hash of the of the content.
   */
  constructor(version, code5, multihash, bytes) {
    this.code = code5;
    this.version = version;
    this.multihash = multihash;
    this.bytes = toArrayBufferBackedArray(bytes);
    this["/"] = this.bytes;
  }
  /**
   * Signalling `cid.asCID === cid` has been replaced with `cid['/'] === cid.bytes`
   * please either use `CID.asCID(cid)` or switch to new signalling mechanism
   *
   * @deprecated
   */
  get asCID() {
    return this;
  }
  // ArrayBufferView
  get byteOffset() {
    return this.bytes.byteOffset;
  }
  // ArrayBufferView
  get byteLength() {
    return this.bytes.byteLength;
  }
  toV0() {
    switch (this.version) {
      case 0: {
        return this;
      }
      case 1: {
        const { code: code5, multihash } = this;
        if (code5 !== DAG_PB_CODE) {
          throw new Error("Cannot convert a non dag-pb CID to CIDv0");
        }
        if (multihash.code !== SHA_256_CODE) {
          throw new Error("Cannot convert non sha2-256 multihash CID to CIDv0");
        }
        return _CID.createV0(multihash);
      }
      default: {
        throw Error(`Can not convert CID version ${this.version} to version 0. This is a bug please report`);
      }
    }
  }
  toV1() {
    switch (this.version) {
      case 0: {
        const { code: code5, digest: digest3 } = this.multihash;
        const multihash = create(code5, digest3);
        return _CID.createV1(this.code, multihash);
      }
      case 1: {
        return this;
      }
      default: {
        throw Error(`Can not convert CID version ${this.version} to version 1. This is a bug please report`);
      }
    }
  }
  equals(other) {
    return _CID.equals(this, other);
  }
  static equals(self, other) {
    const unknown = other;
    return unknown != null && self.code === unknown.code && self.version === unknown.version && equals3(self.multihash, unknown.multihash);
  }
  toString(base3) {
    return format(this, base3);
  }
  toJSON() {
    return { "/": format(this) };
  }
  link() {
    return this;
  }
  [Symbol.toStringTag] = "CID";
  // Legacy
  [Symbol.for("nodejs.util.inspect.custom")]() {
    return `CID(${this.toString()})`;
  }
  /**
   * Takes any input `value` and returns a `CID` instance if it was
   * a `CID` otherwise returns `null`. If `value` is instanceof `CID`
   * it will return value back. If `value` is not instance of this CID
   * class, but is compatible CID it will return new instance of this
   * `CID` class. Otherwise returns null.
   *
   * This allows two different incompatible versions of CID library to
   * co-exist and interop as long as binary interface is compatible.
   */
  static asCID(input) {
    if (input == null) {
      return null;
    }
    const value = input;
    if (value instanceof _CID) {
      return value;
    } else if (value["/"] != null && value["/"] === value.bytes || value.asCID === value) {
      const { version, code: code5, multihash, bytes } = value;
      return new _CID(version, code5, multihash, bytes ?? encodeCID(version, code5, multihash.bytes));
    } else if (value[cidSymbol] === true) {
      const { version, multihash, code: code5 } = value;
      const digest3 = decode4(multihash);
      return _CID.create(version, code5, digest3);
    } else {
      return null;
    }
  }
  /**
   * @param version - Version of the CID
   * @param code - Code of the codec content is encoded in, see https://github.com/multiformats/multicodec/blob/master/table.csv
   * @param digest - (Multi)hash of the of the content.
   */
  static create(version, code5, digest3) {
    if (typeof code5 !== "number") {
      throw new Error("String codecs are no longer supported");
    }
    if (!(digest3.bytes instanceof Uint8Array)) {
      throw new Error("Invalid digest");
    }
    switch (version) {
      case 0: {
        if (code5 !== DAG_PB_CODE) {
          throw new Error(`Version 0 CID must use dag-pb (code: ${DAG_PB_CODE}) block encoding`);
        } else {
          return new _CID(version, code5, digest3, digest3.bytes);
        }
      }
      case 1: {
        const bytes = encodeCID(version, code5, digest3.bytes);
        return new _CID(version, code5, digest3, bytes);
      }
      default: {
        throw new Error("Invalid version");
      }
    }
  }
  /**
   * Simplified version of `create` for CIDv0.
   */
  static createV0(digest3) {
    return _CID.create(0, DAG_PB_CODE, digest3);
  }
  /**
   * Simplified version of `create` for CIDv1.
   *
   * @param code - Content encoding format code.
   * @param digest - Multihash of the content.
   */
  static createV1(code5, digest3) {
    return _CID.create(1, code5, digest3);
  }
  /**
   * Decoded a CID from its binary representation. The byte array must contain
   * only the CID with no additional bytes.
   *
   * An error will be thrown if the bytes provided do not contain a valid
   * binary representation of a CID.
   */
  static decode(bytes) {
    const [cid, remainder] = _CID.decodeFirst(bytes);
    if (remainder.length !== 0) {
      throw new Error("Incorrect length");
    }
    return cid;
  }
  /**
   * Decoded a CID from its binary representation at the beginning of a byte
   * array.
   *
   * Returns an array with the first element containing the CID and the second
   * element containing the remainder of the original byte array. The remainder
   * will be a zero-length byte array if the provided bytes only contained a
   * binary CID representation.
   */
  static decodeFirst(bytes) {
    const specs = _CID.inspectBytes(bytes);
    const prefixSize = specs.size - specs.multihashSize;
    const multihashBytes = coerce(bytes.subarray(prefixSize, prefixSize + specs.multihashSize));
    if (multihashBytes.byteLength !== specs.multihashSize) {
      throw new Error("Incorrect length");
    }
    const digestBytes = multihashBytes.subarray(specs.multihashSize - specs.digestSize);
    const digest3 = new Digest(specs.multihashCode, specs.digestSize, digestBytes, multihashBytes);
    const cid = specs.version === 0 ? _CID.createV0(digest3) : _CID.createV1(specs.codec, digest3);
    return [cid, bytes.subarray(specs.size)];
  }
  /**
   * Inspect the initial bytes of a CID to determine its properties.
   *
   * Involves decoding up to 4 varints. Typically this will require only 4 to 6
   * bytes but for larger multicodec code values and larger multihash digest
   * lengths these varints can be quite large. It is recommended that at least
   * 10 bytes be made available in the `initialBytes` argument for a complete
   * inspection.
   */
  static inspectBytes(initialBytes) {
    let offset = 0;
    const next = () => {
      const [i, length4] = decode3(initialBytes.subarray(offset));
      offset += length4;
      return i;
    };
    let version = next();
    let codec = DAG_PB_CODE;
    if (version === 18) {
      version = 0;
      offset = 0;
    } else if (version === 1) {
      codec = next();
    } else if (version === 0) {
      throw new RangeError("Invalid CID version, v0 is always implicit");
    } else {
      throw new RangeError(`Invalid CID version ${version}`);
    }
    const prefixSize = offset;
    const multihashCode = next();
    const digestSize = next();
    const size = offset + digestSize;
    const multihashSize = size - prefixSize;
    return { version, codec, multihashCode, digestSize, multihashSize, size };
  }
  /**
   * Takes cid in a string representation and creates an instance. If `base`
   * decoder is not provided will use a default from the configuration. It will
   * throw an error if encoding of the CID is not compatible with supplied (or
   * a default decoder).
   */
  static parse(source, base3) {
    const [prefix, bytes] = parseCIDtoBytes(source, base3);
    const cid = _CID.decode(bytes);
    if (cid.version === 0 && source[0] !== "Q") {
      throw Error("Version 0 CID string must not include multibase prefix");
    }
    baseCache(cid).set(prefix, source);
    return cid;
  }
};
function parseCIDtoBytes(source, base3) {
  switch (source[0]) {
    // CIDv0 is parsed differently
    case "Q": {
      const decoder = base3 ?? base58btc;
      return [
        base58btc.prefix,
        decoder.decode(`${base58btc.prefix}${source}`)
      ];
    }
    case base58btc.prefix: {
      const decoder = base3 ?? base58btc;
      return [base58btc.prefix, decoder.decode(source)];
    }
    case base32.prefix: {
      const decoder = base3 ?? base32;
      return [base32.prefix, decoder.decode(source)];
    }
    case base36.prefix: {
      const decoder = base3 ?? base36;
      return [base36.prefix, decoder.decode(source)];
    }
    default: {
      if (base3 == null) {
        throw Error("To parse non base32, base36 or base58btc encoded CID multibase decoder must be provided");
      }
      return [source[0], base3.decode(source)];
    }
  }
}
function toStringV0(bytes, cache3, base3) {
  const { prefix } = base3;
  if (prefix !== base58btc.prefix) {
    throw Error(`Cannot string encode V0 in ${base3.name} encoding`);
  }
  const cid = cache3.get(prefix);
  if (cid == null) {
    const cid2 = base3.encode(bytes).slice(1);
    cache3.set(prefix, cid2);
    return cid2;
  } else {
    return cid;
  }
}
function toStringV1(bytes, cache3, base3) {
  const { prefix } = base3;
  const cid = cache3.get(prefix);
  if (cid == null) {
    const cid2 = base3.encode(bytes);
    cache3.set(prefix, cid2);
    return cid2;
  } else {
    return cid;
  }
}
var DAG_PB_CODE = 112;
var SHA_256_CODE = 18;
function encodeCID(version, code5, multihash) {
  const codeOffset = encodingLength(version);
  const hashOffset = codeOffset + encodingLength(code5);
  const bytes = new Uint8Array(hashOffset + multihash.byteLength);
  encodeTo(version, bytes, 0);
  encodeTo(code5, bytes, codeOffset);
  bytes.set(multihash, hashOffset);
  return bytes;
}
var cidSymbol = Symbol.for("@ipld/js-cid/CID");

// node_modules/.pnpm/@ipld+dag-pb@4.2.0/node_modules/@ipld/dag-pb/src/pb-decode.js
var textDecoder = new TextDecoder();
function decodeVarint(bytes, offset) {
  let v = 0;
  for (let shift = 0; ; shift += 7) {
    if (shift >= 64) {
      throw new Error("protobuf: varint overflow");
    }
    if (offset >= bytes.length) {
      throw new Error("protobuf: unexpected end of data");
    }
    const b = bytes[offset++];
    v += shift < 28 ? (b & 127) << shift : (b & 127) * 2 ** shift;
    if (b < 128) {
      break;
    }
  }
  return [v, offset];
}
function decodeBytes(bytes, offset) {
  let byteLen;
  [byteLen, offset] = decodeVarint(bytes, offset);
  const postOffset = offset + byteLen;
  if (byteLen < 0 || postOffset < 0) {
    throw new Error("protobuf: invalid length");
  }
  if (postOffset > bytes.length) {
    throw new Error("protobuf: unexpected end of data");
  }
  return [bytes.subarray(offset, postOffset), postOffset];
}
function decodeKey(bytes, index) {
  let wire;
  [wire, index] = decodeVarint(bytes, index);
  return [wire & 7, wire >> 3, index];
}
function decodeLink(bytes) {
  const link = {};
  const l = bytes.length;
  let index = 0;
  while (index < l) {
    let wireType, fieldNum;
    [wireType, fieldNum, index] = decodeKey(bytes, index);
    if (fieldNum === 1) {
      if (link.Hash) {
        throw new Error("protobuf: (PBLink) duplicate Hash section");
      }
      if (wireType !== 2) {
        throw new Error(`protobuf: (PBLink) wrong wireType (${wireType}) for Hash`);
      }
      if (link.Name !== void 0) {
        throw new Error("protobuf: (PBLink) invalid order, found Name before Hash");
      }
      if (link.Tsize !== void 0) {
        throw new Error("protobuf: (PBLink) invalid order, found Tsize before Hash");
      }
      [link.Hash, index] = decodeBytes(bytes, index);
    } else if (fieldNum === 2) {
      if (link.Name !== void 0) {
        throw new Error("protobuf: (PBLink) duplicate Name section");
      }
      if (wireType !== 2) {
        throw new Error(`protobuf: (PBLink) wrong wireType (${wireType}) for Name`);
      }
      if (link.Tsize !== void 0) {
        throw new Error("protobuf: (PBLink) invalid order, found Tsize before Name");
      }
      let byts;
      [byts, index] = decodeBytes(bytes, index);
      link.Name = textDecoder.decode(byts);
    } else if (fieldNum === 3) {
      if (link.Tsize !== void 0) {
        throw new Error("protobuf: (PBLink) duplicate Tsize section");
      }
      if (wireType !== 0) {
        throw new Error(`protobuf: (PBLink) wrong wireType (${wireType}) for Tsize`);
      }
      [link.Tsize, index] = decodeVarint(bytes, index);
    } else {
      throw new Error(`protobuf: (PBLink) invalid fieldNumber, expected 1, 2 or 3, got ${fieldNum}`);
    }
  }
  if (index > l) {
    throw new Error("protobuf: (PBLink) unexpected end of data");
  }
  return link;
}
function decodeNode(bytes) {
  const l = bytes.length;
  let index = 0;
  let links = void 0;
  let linksBeforeData = false;
  let data = void 0;
  while (index < l) {
    let wireType, fieldNum;
    [wireType, fieldNum, index] = decodeKey(bytes, index);
    if (wireType !== 2) {
      throw new Error(`protobuf: (PBNode) invalid wireType, expected 2, got ${wireType}`);
    }
    if (fieldNum === 1) {
      if (data) {
        throw new Error("protobuf: (PBNode) duplicate Data section");
      }
      [data, index] = decodeBytes(bytes, index);
      if (links) {
        linksBeforeData = true;
      }
    } else if (fieldNum === 2) {
      if (linksBeforeData) {
        throw new Error("protobuf: (PBNode) duplicate Links section");
      } else if (!links) {
        links = [];
      }
      let byts;
      [byts, index] = decodeBytes(bytes, index);
      links.push(decodeLink(byts));
    } else {
      throw new Error(`protobuf: (PBNode) invalid fieldNumber, expected 1 or 2, got ${fieldNum}`);
    }
  }
  if (index > l) {
    throw new Error("protobuf: (PBNode) unexpected end of data");
  }
  const node = {};
  if (data) {
    node.Data = data;
  }
  node.Links = links || [];
  return node;
}

// node_modules/.pnpm/@ipld+dag-pb@4.2.0/node_modules/@ipld/dag-pb/src/pb-encode.js
var textEncoder = new TextEncoder();
var maxInt32 = 2 ** 32;
var maxUInt32 = 2 ** 31;
function encodeLink(link, bytes) {
  let i = bytes.length;
  if (typeof link.Tsize === "number") {
    if (link.Tsize < 0) {
      throw new Error("Tsize cannot be negative");
    }
    if (!Number.isSafeInteger(link.Tsize)) {
      throw new Error("Tsize too large for encoding");
    }
    i = encodeVarint(bytes, i, link.Tsize) - 1;
    bytes[i] = 24;
  }
  if (typeof link.Name === "string") {
    const nameBytes = textEncoder.encode(link.Name);
    i -= nameBytes.length;
    bytes.set(nameBytes, i);
    i = encodeVarint(bytes, i, nameBytes.length) - 1;
    bytes[i] = 18;
  }
  if (link.Hash) {
    i -= link.Hash.length;
    bytes.set(link.Hash, i);
    i = encodeVarint(bytes, i, link.Hash.length) - 1;
    bytes[i] = 10;
  }
  return bytes.length - i;
}
function encodeData(i, node, bytes) {
  i -= node.Data.length;
  bytes.set(node.Data, i);
  i = encodeVarint(bytes, i, node.Data.length) - 1;
  bytes[i] = 10;
  return i;
}
function encodeNode(node, options) {
  const size = sizeNode(node);
  const bytes = new Uint8Array(size);
  let i = size;
  const fieldOrder = options?.fieldOrder === "data-first" ? options.fieldOrder : "links-first";
  if (node.Data && fieldOrder === "links-first") {
    i = encodeData(i, node, bytes);
  }
  if (node.Links) {
    for (let index = node.Links.length - 1; index >= 0; index--) {
      const size2 = encodeLink(node.Links[index], bytes.subarray(0, i));
      i -= size2;
      i = encodeVarint(bytes, i, size2) - 1;
      bytes[i] = 18;
    }
  }
  if (node.Data && fieldOrder === "data-first") {
    i = encodeData(i, node, bytes);
  }
  return bytes;
}
function sizeLink(link) {
  let n = 0;
  if (link.Hash) {
    const l = link.Hash.length;
    n += 1 + l + sov(l);
  }
  if (typeof link.Name === "string") {
    const l = textEncoder.encode(link.Name).length;
    n += 1 + l + sov(l);
  }
  if (typeof link.Tsize === "number") {
    n += 1 + sov(link.Tsize);
  }
  return n;
}
function sizeNode(node) {
  let n = 0;
  if (node.Data) {
    const l = node.Data.length;
    n += 1 + l + sov(l);
  }
  if (node.Links) {
    for (const link of node.Links) {
      const l = sizeLink(link);
      n += 1 + l + sov(l);
    }
  }
  return n;
}
function encodeVarint(bytes, offset, v) {
  offset -= sov(v);
  const base3 = offset;
  while (v >= maxUInt32) {
    bytes[offset++] = v & 127 | 128;
    v /= 128;
  }
  while (v >= 128) {
    bytes[offset++] = v & 127 | 128;
    v >>>= 7;
  }
  bytes[offset] = v;
  return base3;
}
function sov(x) {
  if (x % 2 === 0) {
    x++;
  }
  return Math.floor((len64(x) + 6) / 7);
}
function len64(x) {
  let n = 0;
  if (x >= maxInt32) {
    x = Math.floor(x / maxInt32);
    n = 32;
  }
  if (x >= 1 << 16) {
    x >>>= 16;
    n += 16;
  }
  if (x >= 1 << 8) {
    x >>>= 8;
    n += 8;
  }
  return n + len8tab[x];
}
var len8tab = [
  0,
  1,
  2,
  2,
  3,
  3,
  3,
  3,
  4,
  4,
  4,
  4,
  4,
  4,
  4,
  4,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  5,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  6,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  7,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8,
  8
];

// node_modules/.pnpm/@ipld+dag-pb@4.2.0/node_modules/@ipld/dag-pb/src/util.js
var pbNodeProperties = ["Data", "Links"];
var pbLinkProperties = ["Hash", "Name", "Tsize"];
var textEncoder2 = new TextEncoder();
function linkComparator(a, b) {
  if (a === b) {
    return 0;
  }
  const abuf = a.Name ? textEncoder2.encode(a.Name) : [];
  const bbuf = b.Name ? textEncoder2.encode(b.Name) : [];
  let x = abuf.length;
  let y = bbuf.length;
  for (let i = 0, len = Math.min(x, y); i < len; ++i) {
    if (abuf[i] !== bbuf[i]) {
      x = abuf[i];
      y = bbuf[i];
      break;
    }
  }
  return x < y ? -1 : y < x ? 1 : 0;
}
function hasOnlyProperties(node, properties) {
  return !Object.keys(node).some((p) => !properties.includes(p));
}
function asLink(link) {
  if (typeof link.asCID === "object") {
    const Hash = CID.asCID(link);
    if (!Hash) {
      throw new TypeError("Invalid DAG-PB form");
    }
    return { Hash };
  }
  if (typeof link !== "object" || Array.isArray(link)) {
    throw new TypeError("Invalid DAG-PB form");
  }
  const pbl = {};
  if (link.Hash) {
    let cid = CID.asCID(link.Hash);
    try {
      if (!cid) {
        if (typeof link.Hash === "string") {
          cid = CID.parse(link.Hash);
        } else if (link.Hash instanceof Uint8Array) {
          cid = CID.decode(link.Hash);
        }
      }
    } catch (e) {
      throw new TypeError(`Invalid DAG-PB form: ${e.message}`);
    }
    if (cid) {
      pbl.Hash = cid;
    }
  }
  if (!pbl.Hash) {
    throw new TypeError("Invalid DAG-PB form");
  }
  if (typeof link.Name === "string") {
    pbl.Name = link.Name;
  }
  if (typeof link.Tsize === "number") {
    pbl.Tsize = link.Tsize;
  }
  return pbl;
}
function prepare(node) {
  if (node instanceof Uint8Array || typeof node === "string") {
    node = { Data: node };
  }
  if (typeof node !== "object" || Array.isArray(node)) {
    throw new TypeError("Invalid DAG-PB form");
  }
  const pbn = {};
  if (node.Data !== void 0) {
    if (typeof node.Data === "string") {
      pbn.Data = textEncoder2.encode(node.Data);
    } else if (node.Data instanceof Uint8Array) {
      pbn.Data = node.Data;
    } else {
      throw new TypeError("Invalid DAG-PB form");
    }
  }
  if (node.Links !== void 0) {
    if (Array.isArray(node.Links)) {
      pbn.Links = node.Links.map(asLink);
      pbn.Links.sort(linkComparator);
    } else {
      throw new TypeError("Invalid DAG-PB form");
    }
  } else {
    pbn.Links = [];
  }
  return pbn;
}
function validate(node) {
  if (!node || typeof node !== "object" || Array.isArray(node) || node instanceof Uint8Array || node["/"] && node["/"] === node.bytes) {
    throw new TypeError("Invalid DAG-PB form");
  }
  if (!hasOnlyProperties(node, pbNodeProperties)) {
    throw new TypeError("Invalid DAG-PB form (extraneous properties)");
  }
  if (node.Data !== void 0 && !(node.Data instanceof Uint8Array)) {
    throw new TypeError("Invalid DAG-PB form (Data must be bytes)");
  }
  if (!Array.isArray(node.Links)) {
    throw new TypeError("Invalid DAG-PB form (Links must be a list)");
  }
  for (let i = 0; i < node.Links.length; i++) {
    const link = node.Links[i];
    if (!link || typeof link !== "object" || Array.isArray(link) || link instanceof Uint8Array || link["/"] && link["/"] === link.bytes) {
      throw new TypeError("Invalid DAG-PB form (bad link)");
    }
    if (!hasOnlyProperties(link, pbLinkProperties)) {
      throw new TypeError("Invalid DAG-PB form (extraneous properties on link)");
    }
    if (link.Hash === void 0) {
      throw new TypeError("Invalid DAG-PB form (link must have a Hash)");
    }
    if (link.Hash == null || !link.Hash["/"] || link.Hash["/"] !== link.Hash.bytes) {
      throw new TypeError("Invalid DAG-PB form (link Hash must be a CID)");
    }
    if (link.Name !== void 0 && typeof link.Name !== "string") {
      throw new TypeError("Invalid DAG-PB form (link Name must be a string)");
    }
    if (link.Tsize !== void 0) {
      if (typeof link.Tsize !== "number" || link.Tsize % 1 !== 0) {
        throw new TypeError("Invalid DAG-PB form (link Tsize must be an integer)");
      }
      if (link.Tsize < 0) {
        throw new TypeError("Invalid DAG-PB form (link Tsize cannot be negative)");
      }
    }
    if (i > 0 && linkComparator(link, node.Links[i - 1]) === -1) {
      throw new TypeError("Invalid DAG-PB form (links must be sorted by Name bytes)");
    }
  }
}
function createNode(data, links = []) {
  return prepare({ Data: data, Links: links });
}
function createLink(name5, size, cid) {
  return asLink({ Hash: cid, Name: name5, Tsize: size });
}
function toByteView(buf) {
  if (buf instanceof ArrayBuffer) {
    return new Uint8Array(buf, 0, buf.byteLength);
  }
  return buf;
}

// node_modules/.pnpm/@ipld+dag-pb@4.2.0/node_modules/@ipld/dag-pb/src/index.js
var name = "dag-pb";
var code = 112;
function encode3(node, options) {
  validate(node);
  const pbn = {};
  if (node.Links) {
    pbn.Links = node.Links.map((l) => {
      const link = {};
      if (l.Hash) {
        link.Hash = l.Hash.bytes;
      }
      if (l.Name !== void 0) {
        link.Name = l.Name;
      }
      if (l.Tsize !== void 0) {
        link.Tsize = l.Tsize;
      }
      return link;
    });
  }
  if (node.Data) {
    pbn.Data = node.Data;
  }
  return encodeNode(pbn, options);
}
function decode5(bytes) {
  const buf = toByteView(bytes);
  const pbn = decodeNode(buf);
  const node = {};
  if (pbn.Data) {
    node.Data = pbn.Data;
  }
  if (pbn.Links) {
    node.Links = pbn.Links.map((l) => {
      const link = {};
      try {
        link.Hash = CID.decode(l.Hash);
      } catch {
      }
      if (!link.Hash) {
        throw new Error("Invalid Hash field found in link, expected CID");
      }
      if (l.Name !== void 0) {
        link.Name = l.Name;
      }
      if (l.Tsize !== void 0) {
        link.Tsize = l.Tsize;
      }
      return link;
    });
  }
  return node;
}

// node_modules/.pnpm/ipfs-unixfs@11.2.5/node_modules/ipfs-unixfs/dist/src/errors.js
var InvalidTypeError = class _InvalidTypeError extends Error {
  static name = "InvalidTypeError";
  static code = "ERR_INVALID_TYPE";
  name = _InvalidTypeError.name;
  code = _InvalidTypeError.code;
  constructor(message2 = "Invalid type") {
    super(message2);
  }
};
var InvalidUnixFSMessageError = class _InvalidUnixFSMessageError extends Error {
  static name = "InvalidUnixFSMessageError";
  static code = "ERR_INVALID_MESSAGE";
  name = _InvalidUnixFSMessageError.name;
  code = _InvalidUnixFSMessageError.code;
  constructor(message2 = "Invalid message") {
    super(message2);
  }
};

// node_modules/.pnpm/uint8-varint@2.0.5/node_modules/uint8-varint/dist/src/index.js
var N12 = Math.pow(2, 7);
var N22 = Math.pow(2, 14);
var N32 = Math.pow(2, 21);
var N42 = Math.pow(2, 28);
var N52 = Math.pow(2, 35);
var N62 = Math.pow(2, 42);
var N72 = Math.pow(2, 49);
var MSB2 = 128;
var REST2 = 127;
function encodingLength2(value) {
  if (value < N12) {
    return 1;
  }
  if (value < N22) {
    return 2;
  }
  if (value < N32) {
    return 3;
  }
  if (value < N42) {
    return 4;
  }
  if (value < N52) {
    return 5;
  }
  if (value < N62) {
    return 6;
  }
  if (value < N72) {
    return 7;
  }
  if (Number.MAX_SAFE_INTEGER != null && value > Number.MAX_SAFE_INTEGER) {
    throw new RangeError("Could not encode varint");
  }
  return 8;
}
function encodeUint8Array(value, buf, offset = 0) {
  switch (encodingLength2(value)) {
    case 8: {
      buf[offset++] = value & 255 | MSB2;
      value /= 128;
    }
    case 7: {
      buf[offset++] = value & 255 | MSB2;
      value /= 128;
    }
    case 6: {
      buf[offset++] = value & 255 | MSB2;
      value /= 128;
    }
    case 5: {
      buf[offset++] = value & 255 | MSB2;
      value /= 128;
    }
    case 4: {
      buf[offset++] = value & 255 | MSB2;
      value >>>= 7;
    }
    case 3: {
      buf[offset++] = value & 255 | MSB2;
      value >>>= 7;
    }
    case 2: {
      buf[offset++] = value & 255 | MSB2;
      value >>>= 7;
    }
    case 1: {
      buf[offset++] = value & 255;
      value >>>= 7;
      break;
    }
    default:
      throw new Error("unreachable");
  }
  return buf;
}
function decodeUint8Array(buf, offset) {
  let b = buf[offset];
  let res = 0;
  res += b & REST2;
  if (b < MSB2) {
    return res;
  }
  b = buf[offset + 1];
  res += (b & REST2) << 7;
  if (b < MSB2) {
    return res;
  }
  b = buf[offset + 2];
  res += (b & REST2) << 14;
  if (b < MSB2) {
    return res;
  }
  b = buf[offset + 3];
  res += (b & REST2) << 21;
  if (b < MSB2) {
    return res;
  }
  b = buf[offset + 4];
  res += (b & REST2) * N42;
  if (b < MSB2) {
    return res;
  }
  b = buf[offset + 5];
  res += (b & REST2) * N52;
  if (b < MSB2) {
    return res;
  }
  b = buf[offset + 6];
  res += (b & REST2) * N62;
  if (b < MSB2) {
    return res;
  }
  b = buf[offset + 7];
  res += (b & REST2) * N72;
  if (b < MSB2) {
    return res;
  }
  throw new RangeError("Could not decode varint");
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/utils/float.js
var f32 = new Float32Array([-0]);
var f8b = new Uint8Array(f32.buffer);
function writeFloatLE(val, buf, pos) {
  f32[0] = val;
  buf[pos] = f8b[0];
  buf[pos + 1] = f8b[1];
  buf[pos + 2] = f8b[2];
  buf[pos + 3] = f8b[3];
}
function readFloatLE(buf, pos) {
  f8b[0] = buf[pos];
  f8b[1] = buf[pos + 1];
  f8b[2] = buf[pos + 2];
  f8b[3] = buf[pos + 3];
  return f32[0];
}
var f64 = new Float64Array([-0]);
var d8b = new Uint8Array(f64.buffer);
function writeDoubleLE(val, buf, pos) {
  f64[0] = val;
  buf[pos] = d8b[0];
  buf[pos + 1] = d8b[1];
  buf[pos + 2] = d8b[2];
  buf[pos + 3] = d8b[3];
  buf[pos + 4] = d8b[4];
  buf[pos + 5] = d8b[5];
  buf[pos + 6] = d8b[6];
  buf[pos + 7] = d8b[7];
}
function readDoubleLE(buf, pos) {
  d8b[0] = buf[pos];
  d8b[1] = buf[pos + 1];
  d8b[2] = buf[pos + 2];
  d8b[3] = buf[pos + 3];
  d8b[4] = buf[pos + 4];
  d8b[5] = buf[pos + 5];
  d8b[6] = buf[pos + 6];
  d8b[7] = buf[pos + 7];
  return f64[0];
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/utils/longbits.js
var MAX_SAFE_NUMBER_INTEGER = BigInt(Number.MAX_SAFE_INTEGER);
var MIN_SAFE_NUMBER_INTEGER = BigInt(Number.MIN_SAFE_INTEGER);
var LongBits = class _LongBits {
  lo;
  hi;
  constructor(lo, hi) {
    this.lo = lo | 0;
    this.hi = hi | 0;
  }
  /**
   * Converts this long bits to a possibly unsafe JavaScript number
   */
  toNumber(unsigned = false) {
    if (!unsigned && this.hi >>> 31 > 0) {
      const lo = ~this.lo + 1 >>> 0;
      let hi = ~this.hi >>> 0;
      if (lo === 0) {
        hi = hi + 1 >>> 0;
      }
      return -(lo + hi * 4294967296);
    }
    return this.lo + this.hi * 4294967296;
  }
  /**
   * Converts this long bits to a bigint
   */
  toBigInt(unsigned = false) {
    if (unsigned) {
      return BigInt(this.lo >>> 0) + (BigInt(this.hi >>> 0) << 32n);
    }
    if (this.hi >>> 31 !== 0) {
      const lo = ~this.lo + 1 >>> 0;
      let hi = ~this.hi >>> 0;
      if (lo === 0) {
        hi = hi + 1 >>> 0;
      }
      return -(BigInt(lo) + (BigInt(hi) << 32n));
    }
    return BigInt(this.lo >>> 0) + (BigInt(this.hi >>> 0) << 32n);
  }
  /**
   * Converts this long bits to a string
   */
  toString(unsigned = false) {
    return this.toBigInt(unsigned).toString();
  }
  /**
   * Zig-zag encodes this long bits
   */
  zzEncode() {
    const mask = this.hi >> 31;
    this.hi = ((this.hi << 1 | this.lo >>> 31) ^ mask) >>> 0;
    this.lo = (this.lo << 1 ^ mask) >>> 0;
    return this;
  }
  /**
   * Zig-zag decodes this long bits
   */
  zzDecode() {
    const mask = -(this.lo & 1);
    this.lo = ((this.lo >>> 1 | this.hi << 31) ^ mask) >>> 0;
    this.hi = (this.hi >>> 1 ^ mask) >>> 0;
    return this;
  }
  /**
   * Calculates the length of this longbits when encoded as a varint.
   */
  length() {
    const part0 = this.lo;
    const part1 = (this.lo >>> 28 | this.hi << 4) >>> 0;
    const part2 = this.hi >>> 24;
    return part2 === 0 ? part1 === 0 ? part0 < 16384 ? part0 < 128 ? 1 : 2 : part0 < 2097152 ? 3 : 4 : part1 < 16384 ? part1 < 128 ? 5 : 6 : part1 < 2097152 ? 7 : 8 : part2 < 128 ? 9 : 10;
  }
  /**
   * Constructs new long bits from the specified number
   */
  static fromBigInt(value) {
    if (value === 0n) {
      return zero;
    }
    if (value < MAX_SAFE_NUMBER_INTEGER && value > MIN_SAFE_NUMBER_INTEGER) {
      return this.fromNumber(Number(value));
    }
    const negative = value < 0n;
    if (negative) {
      value = -value;
    }
    let hi = value >> 32n;
    let lo = value - (hi << 32n);
    if (negative) {
      hi = ~hi | 0n;
      lo = ~lo | 0n;
      if (++lo > TWO_32) {
        lo = 0n;
        if (++hi > TWO_32) {
          hi = 0n;
        }
      }
    }
    return new _LongBits(Number(lo), Number(hi));
  }
  /**
   * Constructs new long bits from the specified number
   */
  static fromNumber(value) {
    if (value === 0) {
      return zero;
    }
    const sign = value < 0;
    if (sign) {
      value = -value;
    }
    let lo = value >>> 0;
    let hi = (value - lo) / 4294967296 >>> 0;
    if (sign) {
      hi = ~hi >>> 0;
      lo = ~lo >>> 0;
      if (++lo > 4294967295) {
        lo = 0;
        if (++hi > 4294967295) {
          hi = 0;
        }
      }
    }
    return new _LongBits(lo, hi);
  }
  /**
   * Constructs new long bits from a number, long or string
   */
  static from(value) {
    if (typeof value === "number") {
      return _LongBits.fromNumber(value);
    }
    if (typeof value === "bigint") {
      return _LongBits.fromBigInt(value);
    }
    if (typeof value === "string") {
      return _LongBits.fromBigInt(BigInt(value));
    }
    return value.low != null || value.high != null ? new _LongBits(value.low >>> 0, value.high >>> 0) : zero;
  }
};
var zero = new LongBits(0, 0);
zero.toBigInt = function() {
  return 0n;
};
zero.zzEncode = zero.zzDecode = function() {
  return this;
};
zero.length = function() {
  return 1;
};
var TWO_32 = 4294967296n;

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/utils/utf8.js
function length2(string3) {
  let len = 0;
  let c = 0;
  for (let i = 0; i < string3.length; ++i) {
    c = string3.charCodeAt(i);
    if (c < 128) {
      len += 1;
    } else if (c < 2048) {
      len += 2;
    } else if ((c & 64512) === 55296 && (string3.charCodeAt(i + 1) & 64512) === 56320) {
      ++i;
      len += 4;
    } else {
      len += 3;
    }
  }
  return len;
}
function read2(buffer, start, end) {
  const len = end - start;
  if (len < 1) {
    return "";
  }
  let parts;
  const chunk = [];
  let i = 0;
  let t;
  while (start < end) {
    t = buffer[start++];
    if (t < 128) {
      chunk[i++] = t;
    } else if (t > 191 && t < 224) {
      chunk[i++] = (t & 31) << 6 | buffer[start++] & 63;
    } else if (t > 239 && t < 365) {
      t = ((t & 7) << 18 | (buffer[start++] & 63) << 12 | (buffer[start++] & 63) << 6 | buffer[start++] & 63) - 65536;
      chunk[i++] = 55296 + (t >> 10);
      chunk[i++] = 56320 + (t & 1023);
    } else {
      chunk[i++] = (t & 15) << 12 | (buffer[start++] & 63) << 6 | buffer[start++] & 63;
    }
    if (i > 8191) {
      (parts ?? (parts = [])).push(String.fromCharCode.apply(String, chunk));
      i = 0;
    }
  }
  if (parts != null) {
    if (i > 0) {
      parts.push(String.fromCharCode.apply(String, chunk.slice(0, i)));
    }
    return parts.join("");
  }
  return String.fromCharCode.apply(String, chunk.slice(0, i));
}
function write(string3, buffer, offset) {
  const start = offset;
  let c1;
  let c2;
  for (let i = 0; i < string3.length; ++i) {
    c1 = string3.charCodeAt(i);
    if (c1 < 128) {
      buffer[offset++] = c1;
    } else if (c1 < 2048) {
      buffer[offset++] = c1 >> 6 | 192;
      buffer[offset++] = c1 & 63 | 128;
    } else if ((c1 & 64512) === 55296 && ((c2 = string3.charCodeAt(i + 1)) & 64512) === 56320) {
      c1 = 65536 + ((c1 & 1023) << 10) + (c2 & 1023);
      ++i;
      buffer[offset++] = c1 >> 18 | 240;
      buffer[offset++] = c1 >> 12 & 63 | 128;
      buffer[offset++] = c1 >> 6 & 63 | 128;
      buffer[offset++] = c1 & 63 | 128;
    } else {
      buffer[offset++] = c1 >> 12 | 224;
      buffer[offset++] = c1 >> 6 & 63 | 128;
      buffer[offset++] = c1 & 63 | 128;
    }
  }
  return offset - start;
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/utils/reader.js
function indexOutOfRange(reader, writeLength) {
  return RangeError(`index out of range: ${reader.pos} + ${writeLength ?? 1} > ${reader.len}`);
}
function readFixed32End(buf, end) {
  return (buf[end - 4] | buf[end - 3] << 8 | buf[end - 2] << 16 | buf[end - 1] << 24) >>> 0;
}
var Uint8ArrayReader = class {
  buf;
  pos;
  len;
  _slice = Uint8Array.prototype.subarray;
  constructor(buffer) {
    this.buf = buffer;
    this.pos = 0;
    this.len = buffer.length;
  }
  /**
   * Reads a varint as an unsigned 32 bit value
   */
  uint32() {
    let value = 4294967295;
    value = (this.buf[this.pos] & 127) >>> 0;
    if (this.buf[this.pos++] < 128) {
      return value;
    }
    value = (value | (this.buf[this.pos] & 127) << 7) >>> 0;
    if (this.buf[this.pos++] < 128) {
      return value;
    }
    value = (value | (this.buf[this.pos] & 127) << 14) >>> 0;
    if (this.buf[this.pos++] < 128) {
      return value;
    }
    value = (value | (this.buf[this.pos] & 127) << 21) >>> 0;
    if (this.buf[this.pos++] < 128) {
      return value;
    }
    value = (value | (this.buf[this.pos] & 15) << 28) >>> 0;
    if (this.buf[this.pos++] < 128) {
      return value;
    }
    if ((this.pos += 5) > this.len) {
      this.pos = this.len;
      throw indexOutOfRange(this, 10);
    }
    return value;
  }
  /**
   * Reads a varint as a signed 32 bit value
   */
  int32() {
    return this.uint32() | 0;
  }
  /**
   * Reads a zig-zag encoded varint as a signed 32 bit value
   */
  sint32() {
    const value = this.uint32();
    return value >>> 1 ^ -(value & 1) | 0;
  }
  /**
   * Reads a varint as a boolean
   */
  bool() {
    return this.uint32() !== 0;
  }
  /**
   * Reads fixed 32 bits as an unsigned 32 bit integer
   */
  fixed32() {
    if (this.pos + 4 > this.len) {
      throw indexOutOfRange(this, 4);
    }
    const res = readFixed32End(this.buf, this.pos += 4);
    return res;
  }
  /**
   * Reads fixed 32 bits as a signed 32 bit integer
   */
  sfixed32() {
    if (this.pos + 4 > this.len) {
      throw indexOutOfRange(this, 4);
    }
    const res = readFixed32End(this.buf, this.pos += 4) | 0;
    return res;
  }
  /**
   * Reads a float (32 bit) as a number
   */
  float() {
    if (this.pos + 4 > this.len) {
      throw indexOutOfRange(this, 4);
    }
    const value = readFloatLE(this.buf, this.pos);
    this.pos += 4;
    return value;
  }
  /**
   * Reads a double (64 bit float) as a number
   */
  double() {
    if (this.pos + 8 > this.len) {
      throw indexOutOfRange(this, 4);
    }
    const value = readDoubleLE(this.buf, this.pos);
    this.pos += 8;
    return value;
  }
  /**
   * Reads a sequence of bytes preceded by its length as a varint
   */
  bytes() {
    const length4 = this.uint32();
    const start = this.pos;
    const end = this.pos + length4;
    if (end > this.len) {
      throw indexOutOfRange(this, length4);
    }
    this.pos += length4;
    return start === end ? new Uint8Array(0) : this.buf.subarray(start, end);
  }
  /**
   * Reads a string preceded by its byte length as a varint
   */
  string() {
    const bytes = this.bytes();
    return read2(bytes, 0, bytes.length);
  }
  /**
   * Skips the specified number of bytes if specified, otherwise skips a varint
   */
  skip(length4) {
    if (typeof length4 === "number") {
      if (this.pos + length4 > this.len) {
        throw indexOutOfRange(this, length4);
      }
      this.pos += length4;
    } else {
      do {
        if (this.pos >= this.len) {
          throw indexOutOfRange(this);
        }
      } while ((this.buf[this.pos++] & 128) !== 0);
    }
    return this;
  }
  /**
   * Skips the next element of the specified wire type
   */
  skipType(wireType) {
    switch (wireType) {
      case 0:
        this.skip();
        break;
      case 1:
        this.skip(8);
        break;
      case 2:
        this.skip(this.uint32());
        break;
      case 3:
        while ((wireType = this.uint32() & 7) !== 4) {
          this.skipType(wireType);
        }
        break;
      case 5:
        this.skip(4);
        break;
      /* istanbul ignore next */
      default:
        throw Error(`invalid wire type ${wireType} at offset ${this.pos}`);
    }
    return this;
  }
  readLongVarint() {
    const bits = new LongBits(0, 0);
    let i = 0;
    if (this.len - this.pos > 4) {
      for (; i < 4; ++i) {
        bits.lo = (bits.lo | (this.buf[this.pos] & 127) << i * 7) >>> 0;
        if (this.buf[this.pos++] < 128) {
          return bits;
        }
      }
      bits.lo = (bits.lo | (this.buf[this.pos] & 127) << 28) >>> 0;
      bits.hi = (bits.hi | (this.buf[this.pos] & 127) >> 4) >>> 0;
      if (this.buf[this.pos++] < 128) {
        return bits;
      }
      i = 0;
    } else {
      for (; i < 3; ++i) {
        if (this.pos >= this.len) {
          throw indexOutOfRange(this);
        }
        bits.lo = (bits.lo | (this.buf[this.pos] & 127) << i * 7) >>> 0;
        if (this.buf[this.pos++] < 128) {
          return bits;
        }
      }
      bits.lo = (bits.lo | (this.buf[this.pos++] & 127) << i * 7) >>> 0;
      return bits;
    }
    if (this.len - this.pos > 4) {
      for (; i < 5; ++i) {
        bits.hi = (bits.hi | (this.buf[this.pos] & 127) << i * 7 + 3) >>> 0;
        if (this.buf[this.pos++] < 128) {
          return bits;
        }
      }
    } else {
      for (; i < 5; ++i) {
        if (this.pos >= this.len) {
          throw indexOutOfRange(this);
        }
        bits.hi = (bits.hi | (this.buf[this.pos] & 127) << i * 7 + 3) >>> 0;
        if (this.buf[this.pos++] < 128) {
          return bits;
        }
      }
    }
    throw Error("invalid varint encoding");
  }
  readFixed64() {
    if (this.pos + 8 > this.len) {
      throw indexOutOfRange(this, 8);
    }
    const lo = readFixed32End(this.buf, this.pos += 4);
    const hi = readFixed32End(this.buf, this.pos += 4);
    return new LongBits(lo, hi);
  }
  /**
   * Reads a varint as a signed 64 bit value
   */
  int64() {
    return this.readLongVarint().toBigInt();
  }
  /**
   * Reads a varint as a signed 64 bit value returned as a possibly unsafe
   * JavaScript number
   */
  int64Number() {
    return this.readLongVarint().toNumber();
  }
  /**
   * Reads a varint as a signed 64 bit value returned as a string
   */
  int64String() {
    return this.readLongVarint().toString();
  }
  /**
   * Reads a varint as an unsigned 64 bit value
   */
  uint64() {
    return this.readLongVarint().toBigInt(true);
  }
  /**
   * Reads a varint as an unsigned 64 bit value returned as a possibly unsafe
   * JavaScript number
   */
  uint64Number() {
    const value = decodeUint8Array(this.buf, this.pos);
    this.pos += encodingLength2(value);
    return value;
  }
  /**
   * Reads a varint as an unsigned 64 bit value returned as a string
   */
  uint64String() {
    return this.readLongVarint().toString(true);
  }
  /**
   * Reads a zig-zag encoded varint as a signed 64 bit value
   */
  sint64() {
    return this.readLongVarint().zzDecode().toBigInt();
  }
  /**
   * Reads a zig-zag encoded varint as a signed 64 bit value returned as a
   * possibly unsafe JavaScript number
   */
  sint64Number() {
    return this.readLongVarint().zzDecode().toNumber();
  }
  /**
   * Reads a zig-zag encoded varint as a signed 64 bit value returned as a
   * string
   */
  sint64String() {
    return this.readLongVarint().zzDecode().toString();
  }
  /**
   * Reads fixed 64 bits
   */
  fixed64() {
    return this.readFixed64().toBigInt();
  }
  /**
   * Reads fixed 64 bits returned as a possibly unsafe JavaScript number
   */
  fixed64Number() {
    return this.readFixed64().toNumber();
  }
  /**
   * Reads fixed 64 bits returned as a string
   */
  fixed64String() {
    return this.readFixed64().toString();
  }
  /**
   * Reads zig-zag encoded fixed 64 bits
   */
  sfixed64() {
    return this.readFixed64().toBigInt();
  }
  /**
   * Reads zig-zag encoded fixed 64 bits returned as a possibly unsafe
   * JavaScript number
   */
  sfixed64Number() {
    return this.readFixed64().toNumber();
  }
  /**
   * Reads zig-zag encoded fixed 64 bits returned as a string
   */
  sfixed64String() {
    return this.readFixed64().toString();
  }
};
function createReader(buf) {
  return new Uint8ArrayReader(buf instanceof Uint8Array ? buf : buf.subarray());
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/decode.js
function decodeMessage(buf, codec, opts) {
  const reader = createReader(buf);
  return codec.decode(reader, void 0, opts);
}

// node_modules/.pnpm/uint8arrays@5.1.1/node_modules/uint8arrays/dist/src/from-string.node.js
import { Buffer as Buffer4 } from "node:buffer";

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base10.js
var base10_exports = {};
__export(base10_exports, {
  base10: () => base10
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bytes.js
var empty2 = new Uint8Array(0);
function equals4(aa, bb) {
  if (aa === bb) {
    return true;
  }
  if (aa.byteLength !== bb.byteLength) {
    return false;
  }
  for (let ii = 0; ii < aa.byteLength; ii++) {
    if (aa[ii] !== bb[ii]) {
      return false;
    }
  }
  return true;
}
function coerce2(o) {
  if (o instanceof Uint8Array && o.constructor.name === "Uint8Array") {
    return o;
  }
  if (o instanceof ArrayBuffer) {
    return new Uint8Array(o);
  }
  if (ArrayBuffer.isView(o)) {
    return new Uint8Array(o.buffer, o.byteOffset, o.byteLength);
  }
  throw new Error("Unknown type, must be binary type");
}
function fromString2(str) {
  return new TextEncoder().encode(str);
}
function toString2(b) {
  return new TextDecoder().decode(b);
}

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/vendor/base-x.js
function base2(ALPHABET, name5) {
  if (ALPHABET.length >= 255) {
    throw new TypeError("Alphabet too long");
  }
  var BASE_MAP = new Uint8Array(256);
  for (var j = 0; j < BASE_MAP.length; j++) {
    BASE_MAP[j] = 255;
  }
  for (var i = 0; i < ALPHABET.length; i++) {
    var x = ALPHABET.charAt(i);
    var xc = x.charCodeAt(0);
    if (BASE_MAP[xc] !== 255) {
      throw new TypeError(x + " is ambiguous");
    }
    BASE_MAP[xc] = i;
  }
  var BASE = ALPHABET.length;
  var LEADER = ALPHABET.charAt(0);
  var FACTOR = Math.log(BASE) / Math.log(256);
  var iFACTOR = Math.log(256) / Math.log(BASE);
  function encode11(source) {
    if (source instanceof Uint8Array)
      ;
    else if (ArrayBuffer.isView(source)) {
      source = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    } else if (Array.isArray(source)) {
      source = Uint8Array.from(source);
    }
    if (!(source instanceof Uint8Array)) {
      throw new TypeError("Expected Uint8Array");
    }
    if (source.length === 0) {
      return "";
    }
    var zeroes = 0;
    var length4 = 0;
    var pbegin = 0;
    var pend = source.length;
    while (pbegin !== pend && source[pbegin] === 0) {
      pbegin++;
      zeroes++;
    }
    var size = (pend - pbegin) * iFACTOR + 1 >>> 0;
    var b58 = new Uint8Array(size);
    while (pbegin !== pend) {
      var carry = source[pbegin];
      var i2 = 0;
      for (var it1 = size - 1; (carry !== 0 || i2 < length4) && it1 !== -1; it1--, i2++) {
        carry += 256 * b58[it1] >>> 0;
        b58[it1] = carry % BASE >>> 0;
        carry = carry / BASE >>> 0;
      }
      if (carry !== 0) {
        throw new Error("Non-zero carry");
      }
      length4 = i2;
      pbegin++;
    }
    var it2 = size - length4;
    while (it2 !== size && b58[it2] === 0) {
      it2++;
    }
    var str = LEADER.repeat(zeroes);
    for (; it2 < size; ++it2) {
      str += ALPHABET.charAt(b58[it2]);
    }
    return str;
  }
  function decodeUnsafe(source) {
    if (typeof source !== "string") {
      throw new TypeError("Expected String");
    }
    if (source.length === 0) {
      return new Uint8Array();
    }
    var psz = 0;
    if (source[psz] === " ") {
      return;
    }
    var zeroes = 0;
    var length4 = 0;
    while (source[psz] === LEADER) {
      zeroes++;
      psz++;
    }
    var size = (source.length - psz) * FACTOR + 1 >>> 0;
    var b256 = new Uint8Array(size);
    while (source[psz]) {
      var carry = BASE_MAP[source.charCodeAt(psz)];
      if (carry === 255) {
        return;
      }
      var i2 = 0;
      for (var it3 = size - 1; (carry !== 0 || i2 < length4) && it3 !== -1; it3--, i2++) {
        carry += BASE * b256[it3] >>> 0;
        b256[it3] = carry % 256 >>> 0;
        carry = carry / 256 >>> 0;
      }
      if (carry !== 0) {
        throw new Error("Non-zero carry");
      }
      length4 = i2;
      psz++;
    }
    if (source[psz] === " ") {
      return;
    }
    var it4 = size - length4;
    while (it4 !== size && b256[it4] === 0) {
      it4++;
    }
    var vch = new Uint8Array(zeroes + (size - it4));
    var j2 = zeroes;
    while (it4 !== size) {
      vch[j2++] = b256[it4++];
    }
    return vch;
  }
  function decode13(string3) {
    var buffer = decodeUnsafe(string3);
    if (buffer) {
      return buffer;
    }
    throw new Error(`Non-${name5} character`);
  }
  return {
    encode: encode11,
    decodeUnsafe,
    decode: decode13
  };
}
var src2 = base2;
var _brrp__multiformats_scope_baseX2 = src2;
var base_x_default2 = _brrp__multiformats_scope_baseX2;

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base.js
var Encoder2 = class {
  name;
  prefix;
  baseEncode;
  constructor(name5, prefix, baseEncode) {
    this.name = name5;
    this.prefix = prefix;
    this.baseEncode = baseEncode;
  }
  encode(bytes) {
    if (bytes instanceof Uint8Array) {
      return `${this.prefix}${this.baseEncode(bytes)}`;
    } else {
      throw Error("Unknown type, must be binary type");
    }
  }
};
var Decoder2 = class {
  name;
  prefix;
  baseDecode;
  prefixCodePoint;
  constructor(name5, prefix, baseDecode) {
    this.name = name5;
    this.prefix = prefix;
    const prefixCodePoint = prefix.codePointAt(0);
    if (prefixCodePoint === void 0) {
      throw new Error("Invalid prefix character");
    }
    this.prefixCodePoint = prefixCodePoint;
    this.baseDecode = baseDecode;
  }
  decode(text) {
    if (typeof text === "string") {
      if (text.codePointAt(0) !== this.prefixCodePoint) {
        throw Error(`Unable to decode multibase string ${JSON.stringify(text)}, ${this.name} decoder only supports inputs prefixed with ${this.prefix}`);
      }
      return this.baseDecode(text.slice(this.prefix.length));
    } else {
      throw Error("Can only multibase decode strings");
    }
  }
  or(decoder) {
    return or2(this, decoder);
  }
};
var ComposedDecoder2 = class {
  decoders;
  constructor(decoders) {
    this.decoders = decoders;
  }
  or(decoder) {
    return or2(this, decoder);
  }
  decode(input) {
    const prefix = input[0];
    const decoder = this.decoders[prefix];
    if (decoder != null) {
      return decoder.decode(input);
    } else {
      throw RangeError(`Unable to decode multibase string ${JSON.stringify(input)}, only inputs prefixed with ${Object.keys(this.decoders)} are supported`);
    }
  }
};
function or2(left, right) {
  return new ComposedDecoder2({
    ...left.decoders ?? { [left.prefix]: left },
    ...right.decoders ?? { [right.prefix]: right }
  });
}
var Codec2 = class {
  name;
  prefix;
  baseEncode;
  baseDecode;
  encoder;
  decoder;
  constructor(name5, prefix, baseEncode, baseDecode) {
    this.name = name5;
    this.prefix = prefix;
    this.baseEncode = baseEncode;
    this.baseDecode = baseDecode;
    this.encoder = new Encoder2(name5, prefix, baseEncode);
    this.decoder = new Decoder2(name5, prefix, baseDecode);
  }
  encode(input) {
    return this.encoder.encode(input);
  }
  decode(input) {
    return this.decoder.decode(input);
  }
};
function from2({ name: name5, prefix, encode: encode11, decode: decode13 }) {
  return new Codec2(name5, prefix, encode11, decode13);
}
function baseX2({ name: name5, prefix, alphabet: alphabet3 }) {
  const { encode: encode11, decode: decode13 } = base_x_default2(alphabet3, name5);
  return from2({
    prefix,
    name: name5,
    encode: encode11,
    decode: (text) => coerce2(decode13(text))
  });
}
function decode6(string3, alphabetIdx, bitsPerChar, name5) {
  let end = string3.length;
  while (string3[end - 1] === "=") {
    --end;
  }
  const out = new Uint8Array(end * bitsPerChar / 8 | 0);
  let bits = 0;
  let buffer = 0;
  let written = 0;
  for (let i = 0; i < end; ++i) {
    const value = alphabetIdx[string3[i]];
    if (value === void 0) {
      throw new SyntaxError(`Non-${name5} character`);
    }
    buffer = buffer << bitsPerChar | value;
    bits += bitsPerChar;
    if (bits >= 8) {
      bits -= 8;
      out[written++] = 255 & buffer >> bits;
    }
  }
  if (bits >= bitsPerChar || (255 & buffer << 8 - bits) !== 0) {
    throw new SyntaxError("Unexpected end of data");
  }
  return out;
}
function encode4(data, alphabet3, bitsPerChar) {
  const pad = alphabet3[alphabet3.length - 1] === "=";
  const mask = (1 << bitsPerChar) - 1;
  let out = "";
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < data.length; ++i) {
    buffer = buffer << 8 | data[i];
    bits += 8;
    while (bits > bitsPerChar) {
      bits -= bitsPerChar;
      out += alphabet3[mask & buffer >> bits];
    }
  }
  if (bits !== 0) {
    out += alphabet3[mask & buffer << bitsPerChar - bits];
  }
  if (pad) {
    while ((out.length * bitsPerChar & 7) !== 0) {
      out += "=";
    }
  }
  return out;
}
function createAlphabetIdx2(alphabet3) {
  const alphabetIdx = {};
  for (let i = 0; i < alphabet3.length; ++i) {
    alphabetIdx[alphabet3[i]] = i;
  }
  return alphabetIdx;
}
function rfc46482({ name: name5, prefix, bitsPerChar, alphabet: alphabet3 }) {
  const alphabetIdx = createAlphabetIdx2(alphabet3);
  return from2({
    prefix,
    name: name5,
    encode(input) {
      return encode4(input, alphabet3, bitsPerChar);
    },
    decode(input) {
      return decode6(input, alphabetIdx, bitsPerChar, name5);
    }
  });
}

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base10.js
var base10 = baseX2({
  prefix: "9",
  name: "base10",
  alphabet: "0123456789"
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base16.js
var base16_exports = {};
__export(base16_exports, {
  base16: () => base16,
  base16upper: () => base16upper
});
var base16 = rfc46482({
  prefix: "f",
  name: "base16",
  alphabet: "0123456789abcdef",
  bitsPerChar: 4
});
var base16upper = rfc46482({
  prefix: "F",
  name: "base16upper",
  alphabet: "0123456789ABCDEF",
  bitsPerChar: 4
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base2.js
var base2_exports = {};
__export(base2_exports, {
  base2: () => base22
});
var base22 = rfc46482({
  prefix: "0",
  name: "base2",
  alphabet: "01",
  bitsPerChar: 1
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base256emoji.js
var base256emoji_exports = {};
__export(base256emoji_exports, {
  base256emoji: () => base256emoji
});
var alphabet = Array.from("\u{1F680}\u{1FA90}\u2604\u{1F6F0}\u{1F30C}\u{1F311}\u{1F312}\u{1F313}\u{1F314}\u{1F315}\u{1F316}\u{1F317}\u{1F318}\u{1F30D}\u{1F30F}\u{1F30E}\u{1F409}\u2600\u{1F4BB}\u{1F5A5}\u{1F4BE}\u{1F4BF}\u{1F602}\u2764\u{1F60D}\u{1F923}\u{1F60A}\u{1F64F}\u{1F495}\u{1F62D}\u{1F618}\u{1F44D}\u{1F605}\u{1F44F}\u{1F601}\u{1F525}\u{1F970}\u{1F494}\u{1F496}\u{1F499}\u{1F622}\u{1F914}\u{1F606}\u{1F644}\u{1F4AA}\u{1F609}\u263A\u{1F44C}\u{1F917}\u{1F49C}\u{1F614}\u{1F60E}\u{1F607}\u{1F339}\u{1F926}\u{1F389}\u{1F49E}\u270C\u2728\u{1F937}\u{1F631}\u{1F60C}\u{1F338}\u{1F64C}\u{1F60B}\u{1F497}\u{1F49A}\u{1F60F}\u{1F49B}\u{1F642}\u{1F493}\u{1F929}\u{1F604}\u{1F600}\u{1F5A4}\u{1F603}\u{1F4AF}\u{1F648}\u{1F447}\u{1F3B6}\u{1F612}\u{1F92D}\u2763\u{1F61C}\u{1F48B}\u{1F440}\u{1F62A}\u{1F611}\u{1F4A5}\u{1F64B}\u{1F61E}\u{1F629}\u{1F621}\u{1F92A}\u{1F44A}\u{1F973}\u{1F625}\u{1F924}\u{1F449}\u{1F483}\u{1F633}\u270B\u{1F61A}\u{1F61D}\u{1F634}\u{1F31F}\u{1F62C}\u{1F643}\u{1F340}\u{1F337}\u{1F63B}\u{1F613}\u2B50\u2705\u{1F97A}\u{1F308}\u{1F608}\u{1F918}\u{1F4A6}\u2714\u{1F623}\u{1F3C3}\u{1F490}\u2639\u{1F38A}\u{1F498}\u{1F620}\u261D\u{1F615}\u{1F33A}\u{1F382}\u{1F33B}\u{1F610}\u{1F595}\u{1F49D}\u{1F64A}\u{1F639}\u{1F5E3}\u{1F4AB}\u{1F480}\u{1F451}\u{1F3B5}\u{1F91E}\u{1F61B}\u{1F534}\u{1F624}\u{1F33C}\u{1F62B}\u26BD\u{1F919}\u2615\u{1F3C6}\u{1F92B}\u{1F448}\u{1F62E}\u{1F646}\u{1F37B}\u{1F343}\u{1F436}\u{1F481}\u{1F632}\u{1F33F}\u{1F9E1}\u{1F381}\u26A1\u{1F31E}\u{1F388}\u274C\u270A\u{1F44B}\u{1F630}\u{1F928}\u{1F636}\u{1F91D}\u{1F6B6}\u{1F4B0}\u{1F353}\u{1F4A2}\u{1F91F}\u{1F641}\u{1F6A8}\u{1F4A8}\u{1F92C}\u2708\u{1F380}\u{1F37A}\u{1F913}\u{1F619}\u{1F49F}\u{1F331}\u{1F616}\u{1F476}\u{1F974}\u25B6\u27A1\u2753\u{1F48E}\u{1F4B8}\u2B07\u{1F628}\u{1F31A}\u{1F98B}\u{1F637}\u{1F57A}\u26A0\u{1F645}\u{1F61F}\u{1F635}\u{1F44E}\u{1F932}\u{1F920}\u{1F927}\u{1F4CC}\u{1F535}\u{1F485}\u{1F9D0}\u{1F43E}\u{1F352}\u{1F617}\u{1F911}\u{1F30A}\u{1F92F}\u{1F437}\u260E\u{1F4A7}\u{1F62F}\u{1F486}\u{1F446}\u{1F3A4}\u{1F647}\u{1F351}\u2744\u{1F334}\u{1F4A3}\u{1F438}\u{1F48C}\u{1F4CD}\u{1F940}\u{1F922}\u{1F445}\u{1F4A1}\u{1F4A9}\u{1F450}\u{1F4F8}\u{1F47B}\u{1F910}\u{1F92E}\u{1F3BC}\u{1F975}\u{1F6A9}\u{1F34E}\u{1F34A}\u{1F47C}\u{1F48D}\u{1F4E3}\u{1F942}");
var alphabetBytesToChars = alphabet.reduce((p, c, i) => {
  p[i] = c;
  return p;
}, []);
var alphabetCharsToBytes = alphabet.reduce((p, c, i) => {
  const codePoint = c.codePointAt(0);
  if (codePoint == null) {
    throw new Error(`Invalid character: ${c}`);
  }
  p[codePoint] = i;
  return p;
}, []);
function encode5(data) {
  return data.reduce((p, c) => {
    p += alphabetBytesToChars[c];
    return p;
  }, "");
}
function decode7(str) {
  const byts = [];
  for (const char of str) {
    const codePoint = char.codePointAt(0);
    if (codePoint == null) {
      throw new Error(`Invalid character: ${char}`);
    }
    const byt = alphabetCharsToBytes[codePoint];
    if (byt == null) {
      throw new Error(`Non-base256emoji character: ${char}`);
    }
    byts.push(byt);
  }
  return new Uint8Array(byts);
}
var base256emoji = from2({
  prefix: "\u{1F680}",
  name: "base256emoji",
  encode: encode5,
  decode: decode7
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base32.js
var base32_exports2 = {};
__export(base32_exports2, {
  base32: () => base322,
  base32hex: () => base32hex2,
  base32hexpad: () => base32hexpad2,
  base32hexpadupper: () => base32hexpadupper2,
  base32hexupper: () => base32hexupper2,
  base32pad: () => base32pad2,
  base32padupper: () => base32padupper2,
  base32upper: () => base32upper2,
  base32z: () => base32z2
});
var base322 = rfc46482({
  prefix: "b",
  name: "base32",
  alphabet: "abcdefghijklmnopqrstuvwxyz234567",
  bitsPerChar: 5
});
var base32upper2 = rfc46482({
  prefix: "B",
  name: "base32upper",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",
  bitsPerChar: 5
});
var base32pad2 = rfc46482({
  prefix: "c",
  name: "base32pad",
  alphabet: "abcdefghijklmnopqrstuvwxyz234567=",
  bitsPerChar: 5
});
var base32padupper2 = rfc46482({
  prefix: "C",
  name: "base32padupper",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567=",
  bitsPerChar: 5
});
var base32hex2 = rfc46482({
  prefix: "v",
  name: "base32hex",
  alphabet: "0123456789abcdefghijklmnopqrstuv",
  bitsPerChar: 5
});
var base32hexupper2 = rfc46482({
  prefix: "V",
  name: "base32hexupper",
  alphabet: "0123456789ABCDEFGHIJKLMNOPQRSTUV",
  bitsPerChar: 5
});
var base32hexpad2 = rfc46482({
  prefix: "t",
  name: "base32hexpad",
  alphabet: "0123456789abcdefghijklmnopqrstuv=",
  bitsPerChar: 5
});
var base32hexpadupper2 = rfc46482({
  prefix: "T",
  name: "base32hexpadupper",
  alphabet: "0123456789ABCDEFGHIJKLMNOPQRSTUV=",
  bitsPerChar: 5
});
var base32z2 = rfc46482({
  prefix: "h",
  name: "base32z",
  alphabet: "ybndrfg8ejkmcpqxot1uwisza345h769",
  bitsPerChar: 5
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base36.js
var base36_exports2 = {};
__export(base36_exports2, {
  base36: () => base362,
  base36upper: () => base36upper2
});
var base362 = baseX2({
  prefix: "k",
  name: "base36",
  alphabet: "0123456789abcdefghijklmnopqrstuvwxyz"
});
var base36upper2 = baseX2({
  prefix: "K",
  name: "base36upper",
  alphabet: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base58.js
var base58_exports2 = {};
__export(base58_exports2, {
  base58btc: () => base58btc2,
  base58flickr: () => base58flickr2
});
var base58btc2 = baseX2({
  name: "base58btc",
  prefix: "z",
  alphabet: "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
});
var base58flickr2 = baseX2({
  name: "base58flickr",
  prefix: "Z",
  alphabet: "123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ"
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base64.js
var base64_exports = {};
__export(base64_exports, {
  base64: () => base64,
  base64pad: () => base64pad,
  base64url: () => base64url,
  base64urlpad: () => base64urlpad
});
var base64 = rfc46482({
  prefix: "m",
  name: "base64",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
  bitsPerChar: 6
});
var base64pad = rfc46482({
  prefix: "M",
  name: "base64pad",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=",
  bitsPerChar: 6
});
var base64url = rfc46482({
  prefix: "u",
  name: "base64url",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
  bitsPerChar: 6
});
var base64urlpad = rfc46482({
  prefix: "U",
  name: "base64urlpad",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_=",
  bitsPerChar: 6
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/base8.js
var base8_exports = {};
__export(base8_exports, {
  base8: () => base8
});
var base8 = rfc46482({
  prefix: "7",
  name: "base8",
  alphabet: "01234567",
  bitsPerChar: 3
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/bases/identity.js
var identity_exports = {};
__export(identity_exports, {
  identity: () => identity
});
var identity = from2({
  prefix: "\0",
  name: "identity",
  encode: (buf) => toString2(buf),
  decode: (str) => fromString2(str)
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/codecs/json.js
var textEncoder3 = new TextEncoder();
var textDecoder2 = new TextDecoder();

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/codecs/raw.js
var raw_exports = {};
__export(raw_exports, {
  code: () => code2,
  decode: () => decode8,
  encode: () => encode6,
  name: () => name2
});
var name2 = "raw";
var code2 = 85;
function encode6(node) {
  return coerce2(node);
}
function decode8(data) {
  return coerce2(data);
}

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/hashes/identity.js
var identity_exports2 = {};
__export(identity_exports2, {
  identity: () => identity2
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/vendor/varint.js
var encode_12 = encode7;
var MSB3 = 128;
var REST3 = 127;
var MSBALL2 = ~REST3;
var INT2 = Math.pow(2, 31);
function encode7(num, out, offset) {
  out = out || [];
  offset = offset || 0;
  var oldOffset = offset;
  while (num >= INT2) {
    out[offset++] = num & 255 | MSB3;
    num /= 128;
  }
  while (num & MSBALL2) {
    out[offset++] = num & 255 | MSB3;
    num >>>= 7;
  }
  out[offset] = num | 0;
  encode7.bytes = offset - oldOffset + 1;
  return out;
}
var decode9 = read3;
var MSB$12 = 128;
var REST$12 = 127;
function read3(buf, offset) {
  var res = 0, offset = offset || 0, shift = 0, counter = offset, b, l = buf.length;
  do {
    if (counter >= l) {
      read3.bytes = 0;
      throw new RangeError("Could not decode varint");
    }
    b = buf[counter++];
    res += shift < 28 ? (b & REST$12) << shift : (b & REST$12) * Math.pow(2, shift);
    shift += 7;
  } while (b >= MSB$12);
  read3.bytes = counter - offset;
  return res;
}
var N13 = Math.pow(2, 7);
var N23 = Math.pow(2, 14);
var N33 = Math.pow(2, 21);
var N43 = Math.pow(2, 28);
var N53 = Math.pow(2, 35);
var N63 = Math.pow(2, 42);
var N73 = Math.pow(2, 49);
var N82 = Math.pow(2, 56);
var N92 = Math.pow(2, 63);
var length3 = function(value) {
  return value < N13 ? 1 : value < N23 ? 2 : value < N33 ? 3 : value < N43 ? 4 : value < N53 ? 5 : value < N63 ? 6 : value < N73 ? 7 : value < N82 ? 8 : value < N92 ? 9 : 10;
};
var varint2 = {
  encode: encode_12,
  decode: decode9,
  encodingLength: length3
};
var _brrp_varint2 = varint2;
var varint_default2 = _brrp_varint2;

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/varint.js
function decode10(data, offset = 0) {
  const code5 = varint_default2.decode(data, offset);
  return [code5, varint_default2.decode.bytes];
}
function encodeTo2(int, target, offset = 0) {
  varint_default2.encode(int, target, offset);
  return target;
}
function encodingLength3(int) {
  return varint_default2.encodingLength(int);
}

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/hashes/digest.js
function create2(code5, digest3) {
  const size = digest3.byteLength;
  const sizeOffset = encodingLength3(code5);
  const digestOffset = sizeOffset + encodingLength3(size);
  const bytes = new Uint8Array(digestOffset + size);
  encodeTo2(code5, bytes, 0);
  encodeTo2(size, bytes, sizeOffset);
  bytes.set(digest3, digestOffset);
  return new Digest2(code5, size, digest3, bytes);
}
function decode11(multihash) {
  const bytes = coerce2(multihash);
  const [code5, sizeOffset] = decode10(bytes);
  const [size, digestOffset] = decode10(bytes.subarray(sizeOffset));
  const digest3 = bytes.subarray(sizeOffset + digestOffset);
  if (digest3.byteLength !== size) {
    throw new Error("Incorrect length");
  }
  return new Digest2(code5, size, digest3, bytes);
}
function equals5(a, b) {
  if (a === b) {
    return true;
  } else {
    const data = b;
    return a.code === data.code && a.size === data.size && data.bytes instanceof Uint8Array && equals4(a.bytes, data.bytes);
  }
}
var Digest2 = class {
  code;
  size;
  digest;
  bytes;
  /**
   * Creates a multihash digest.
   */
  constructor(code5, size, digest3, bytes) {
    this.code = code5;
    this.size = size;
    this.digest = digest3;
    this.bytes = bytes;
  }
};

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/hashes/identity.js
var code3 = 0;
var name3 = "identity";
var encode8 = coerce2;
function digest(input, options) {
  if (options?.truncate != null && options.truncate !== input.byteLength) {
    if (options.truncate < 0 || options.truncate > input.byteLength) {
      throw new Error(`Invalid truncate option, must be less than or equal to ${input.byteLength}`);
    }
    input = input.subarray(0, options.truncate);
  }
  return create2(code3, encode8(input));
}
var identity2 = { code: code3, name: name3, encode: encode8, digest };

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/hashes/sha2.js
var sha2_exports = {};
__export(sha2_exports, {
  sha256: () => sha256,
  sha512: () => sha512
});
import crypto from "crypto";

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/hashes/hasher.js
var DEFAULT_MIN_DIGEST_LENGTH = 20;
function from3({ name: name5, code: code5, encode: encode11, minDigestLength, maxDigestLength }) {
  return new Hasher(name5, code5, encode11, minDigestLength, maxDigestLength);
}
var Hasher = class {
  name;
  code;
  encode;
  minDigestLength;
  maxDigestLength;
  constructor(name5, code5, encode11, minDigestLength, maxDigestLength) {
    this.name = name5;
    this.code = code5;
    this.encode = encode11;
    this.minDigestLength = minDigestLength ?? DEFAULT_MIN_DIGEST_LENGTH;
    this.maxDigestLength = maxDigestLength;
  }
  digest(input, options) {
    if (options?.truncate != null) {
      if (options.truncate < this.minDigestLength) {
        throw new Error(`Invalid truncate option, must be greater than or equal to ${this.minDigestLength}`);
      }
      if (this.maxDigestLength != null && options.truncate > this.maxDigestLength) {
        throw new Error(`Invalid truncate option, must be less than or equal to ${this.maxDigestLength}`);
      }
    }
    if (input instanceof Uint8Array) {
      const result = this.encode(input);
      if (result instanceof Uint8Array) {
        return createDigest(result, this.code, options?.truncate);
      }
      return result.then((digest3) => createDigest(digest3, this.code, options?.truncate));
    } else {
      throw Error("Unknown type, must be binary type");
    }
  }
};
function createDigest(digest3, code5, truncate) {
  if (truncate != null && truncate !== digest3.byteLength) {
    if (truncate > digest3.byteLength) {
      throw new Error(`Invalid truncate option, must be less than or equal to ${digest3.byteLength}`);
    }
    digest3 = digest3.subarray(0, truncate);
  }
  return create2(code5, digest3);
}

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/hashes/sha2.js
var sha256 = from3({
  name: "sha2-256",
  code: 18,
  encode: (input) => coerce2(crypto.createHash("sha256").update(input).digest())
});
var sha512 = from3({
  name: "sha2-512",
  code: 19,
  encode: (input) => coerce2(crypto.createHash("sha512").update(input).digest())
});

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/cid.js
function format2(link, base3) {
  const { bytes, version } = link;
  switch (version) {
    case 0:
      return toStringV02(bytes, baseCache2(link), base3 ?? base58btc2.encoder);
    default:
      return toStringV12(bytes, baseCache2(link), base3 ?? base322.encoder);
  }
}
var cache2 = /* @__PURE__ */ new WeakMap();
function baseCache2(cid) {
  const baseCache3 = cache2.get(cid);
  if (baseCache3 == null) {
    const baseCache4 = /* @__PURE__ */ new Map();
    cache2.set(cid, baseCache4);
    return baseCache4;
  }
  return baseCache3;
}
var CID2 = class _CID {
  code;
  version;
  multihash;
  bytes;
  "/";
  /**
   * @param version - Version of the CID
   * @param code - Code of the codec content is encoded in, see https://github.com/multiformats/multicodec/blob/master/table.csv
   * @param multihash - (Multi)hash of the of the content.
   */
  constructor(version, code5, multihash, bytes) {
    this.code = code5;
    this.version = version;
    this.multihash = multihash;
    this.bytes = bytes;
    this["/"] = bytes;
  }
  /**
   * Signalling `cid.asCID === cid` has been replaced with `cid['/'] === cid.bytes`
   * please either use `CID.asCID(cid)` or switch to new signalling mechanism
   *
   * @deprecated
   */
  get asCID() {
    return this;
  }
  // ArrayBufferView
  get byteOffset() {
    return this.bytes.byteOffset;
  }
  // ArrayBufferView
  get byteLength() {
    return this.bytes.byteLength;
  }
  toV0() {
    switch (this.version) {
      case 0: {
        return this;
      }
      case 1: {
        const { code: code5, multihash } = this;
        if (code5 !== DAG_PB_CODE2) {
          throw new Error("Cannot convert a non dag-pb CID to CIDv0");
        }
        if (multihash.code !== SHA_256_CODE2) {
          throw new Error("Cannot convert non sha2-256 multihash CID to CIDv0");
        }
        return _CID.createV0(multihash);
      }
      default: {
        throw Error(`Can not convert CID version ${this.version} to version 0. This is a bug please report`);
      }
    }
  }
  toV1() {
    switch (this.version) {
      case 0: {
        const { code: code5, digest: digest3 } = this.multihash;
        const multihash = create2(code5, digest3);
        return _CID.createV1(this.code, multihash);
      }
      case 1: {
        return this;
      }
      default: {
        throw Error(`Can not convert CID version ${this.version} to version 1. This is a bug please report`);
      }
    }
  }
  equals(other) {
    return _CID.equals(this, other);
  }
  static equals(self, other) {
    const unknown = other;
    return unknown != null && self.code === unknown.code && self.version === unknown.version && equals5(self.multihash, unknown.multihash);
  }
  toString(base3) {
    return format2(this, base3);
  }
  toJSON() {
    return { "/": format2(this) };
  }
  link() {
    return this;
  }
  [Symbol.toStringTag] = "CID";
  // Legacy
  [Symbol.for("nodejs.util.inspect.custom")]() {
    return `CID(${this.toString()})`;
  }
  /**
   * Takes any input `value` and returns a `CID` instance if it was
   * a `CID` otherwise returns `null`. If `value` is instanceof `CID`
   * it will return value back. If `value` is not instance of this CID
   * class, but is compatible CID it will return new instance of this
   * `CID` class. Otherwise returns null.
   *
   * This allows two different incompatible versions of CID library to
   * co-exist and interop as long as binary interface is compatible.
   */
  static asCID(input) {
    if (input == null) {
      return null;
    }
    const value = input;
    if (value instanceof _CID) {
      return value;
    } else if (value["/"] != null && value["/"] === value.bytes || value.asCID === value) {
      const { version, code: code5, multihash, bytes } = value;
      return new _CID(version, code5, multihash, bytes ?? encodeCID2(version, code5, multihash.bytes));
    } else if (value[cidSymbol2] === true) {
      const { version, multihash, code: code5 } = value;
      const digest3 = decode11(multihash);
      return _CID.create(version, code5, digest3);
    } else {
      return null;
    }
  }
  /**
   * @param version - Version of the CID
   * @param code - Code of the codec content is encoded in, see https://github.com/multiformats/multicodec/blob/master/table.csv
   * @param digest - (Multi)hash of the of the content.
   */
  static create(version, code5, digest3) {
    if (typeof code5 !== "number") {
      throw new Error("String codecs are no longer supported");
    }
    if (!(digest3.bytes instanceof Uint8Array)) {
      throw new Error("Invalid digest");
    }
    switch (version) {
      case 0: {
        if (code5 !== DAG_PB_CODE2) {
          throw new Error(`Version 0 CID must use dag-pb (code: ${DAG_PB_CODE2}) block encoding`);
        } else {
          return new _CID(version, code5, digest3, digest3.bytes);
        }
      }
      case 1: {
        const bytes = encodeCID2(version, code5, digest3.bytes);
        return new _CID(version, code5, digest3, bytes);
      }
      default: {
        throw new Error("Invalid version");
      }
    }
  }
  /**
   * Simplified version of `create` for CIDv0.
   */
  static createV0(digest3) {
    return _CID.create(0, DAG_PB_CODE2, digest3);
  }
  /**
   * Simplified version of `create` for CIDv1.
   *
   * @param code - Content encoding format code.
   * @param digest - Multihash of the content.
   */
  static createV1(code5, digest3) {
    return _CID.create(1, code5, digest3);
  }
  /**
   * Decoded a CID from its binary representation. The byte array must contain
   * only the CID with no additional bytes.
   *
   * An error will be thrown if the bytes provided do not contain a valid
   * binary representation of a CID.
   */
  static decode(bytes) {
    const [cid, remainder] = _CID.decodeFirst(bytes);
    if (remainder.length !== 0) {
      throw new Error("Incorrect length");
    }
    return cid;
  }
  /**
   * Decoded a CID from its binary representation at the beginning of a byte
   * array.
   *
   * Returns an array with the first element containing the CID and the second
   * element containing the remainder of the original byte array. The remainder
   * will be a zero-length byte array if the provided bytes only contained a
   * binary CID representation.
   */
  static decodeFirst(bytes) {
    const specs = _CID.inspectBytes(bytes);
    const prefixSize = specs.size - specs.multihashSize;
    const multihashBytes = coerce2(bytes.subarray(prefixSize, prefixSize + specs.multihashSize));
    if (multihashBytes.byteLength !== specs.multihashSize) {
      throw new Error("Incorrect length");
    }
    const digestBytes = multihashBytes.subarray(specs.multihashSize - specs.digestSize);
    const digest3 = new Digest2(specs.multihashCode, specs.digestSize, digestBytes, multihashBytes);
    const cid = specs.version === 0 ? _CID.createV0(digest3) : _CID.createV1(specs.codec, digest3);
    return [cid, bytes.subarray(specs.size)];
  }
  /**
   * Inspect the initial bytes of a CID to determine its properties.
   *
   * Involves decoding up to 4 varints. Typically this will require only 4 to 6
   * bytes but for larger multicodec code values and larger multihash digest
   * lengths these varints can be quite large. It is recommended that at least
   * 10 bytes be made available in the `initialBytes` argument for a complete
   * inspection.
   */
  static inspectBytes(initialBytes) {
    let offset = 0;
    const next = () => {
      const [i, length4] = decode10(initialBytes.subarray(offset));
      offset += length4;
      return i;
    };
    let version = next();
    let codec = DAG_PB_CODE2;
    if (version === 18) {
      version = 0;
      offset = 0;
    } else {
      codec = next();
    }
    if (version !== 0 && version !== 1) {
      throw new RangeError(`Invalid CID version ${version}`);
    }
    const prefixSize = offset;
    const multihashCode = next();
    const digestSize = next();
    const size = offset + digestSize;
    const multihashSize = size - prefixSize;
    return { version, codec, multihashCode, digestSize, multihashSize, size };
  }
  /**
   * Takes cid in a string representation and creates an instance. If `base`
   * decoder is not provided will use a default from the configuration. It will
   * throw an error if encoding of the CID is not compatible with supplied (or
   * a default decoder).
   */
  static parse(source, base3) {
    const [prefix, bytes] = parseCIDtoBytes2(source, base3);
    const cid = _CID.decode(bytes);
    if (cid.version === 0 && source[0] !== "Q") {
      throw Error("Version 0 CID string must not include multibase prefix");
    }
    baseCache2(cid).set(prefix, source);
    return cid;
  }
};
function parseCIDtoBytes2(source, base3) {
  switch (source[0]) {
    // CIDv0 is parsed differently
    case "Q": {
      const decoder = base3 ?? base58btc2;
      return [
        base58btc2.prefix,
        decoder.decode(`${base58btc2.prefix}${source}`)
      ];
    }
    case base58btc2.prefix: {
      const decoder = base3 ?? base58btc2;
      return [base58btc2.prefix, decoder.decode(source)];
    }
    case base322.prefix: {
      const decoder = base3 ?? base322;
      return [base322.prefix, decoder.decode(source)];
    }
    case base362.prefix: {
      const decoder = base3 ?? base362;
      return [base362.prefix, decoder.decode(source)];
    }
    default: {
      if (base3 == null) {
        throw Error("To parse non base32, base36 or base58btc encoded CID multibase decoder must be provided");
      }
      return [source[0], base3.decode(source)];
    }
  }
}
function toStringV02(bytes, cache3, base3) {
  const { prefix } = base3;
  if (prefix !== base58btc2.prefix) {
    throw Error(`Cannot string encode V0 in ${base3.name} encoding`);
  }
  const cid = cache3.get(prefix);
  if (cid == null) {
    const cid2 = base3.encode(bytes).slice(1);
    cache3.set(prefix, cid2);
    return cid2;
  } else {
    return cid;
  }
}
function toStringV12(bytes, cache3, base3) {
  const { prefix } = base3;
  const cid = cache3.get(prefix);
  if (cid == null) {
    const cid2 = base3.encode(bytes);
    cache3.set(prefix, cid2);
    return cid2;
  } else {
    return cid;
  }
}
var DAG_PB_CODE2 = 112;
var SHA_256_CODE2 = 18;
function encodeCID2(version, code5, multihash) {
  const codeOffset = encodingLength3(version);
  const hashOffset = codeOffset + encodingLength3(code5);
  const bytes = new Uint8Array(hashOffset + multihash.byteLength);
  encodeTo2(version, bytes, 0);
  encodeTo2(code5, bytes, codeOffset);
  bytes.set(multihash, hashOffset);
  return bytes;
}
var cidSymbol2 = Symbol.for("@ipld/js-cid/CID");

// node_modules/.pnpm/multiformats@13.4.2/node_modules/multiformats/dist/src/basics.js
var bases = { ...identity_exports, ...base2_exports, ...base8_exports, ...base10_exports, ...base16_exports, ...base32_exports2, ...base36_exports2, ...base58_exports2, ...base64_exports, ...base256emoji_exports };
var hashes = { ...sha2_exports, ...identity_exports2 };

// node_modules/.pnpm/uint8arrays@5.1.1/node_modules/uint8arrays/dist/src/util/bases.js
function createCodec(name5, prefix, encode11, decode13) {
  return {
    name: name5,
    prefix,
    encoder: {
      name: name5,
      prefix,
      encode: encode11
    },
    decoder: {
      decode: decode13
    }
  };
}
var string = createCodec("utf8", "u", (buf) => {
  const decoder = new TextDecoder("utf8");
  return "u" + decoder.decode(buf);
}, (str) => {
  const encoder = new TextEncoder();
  return encoder.encode(str.substring(1));
});
var ascii = createCodec("ascii", "a", (buf) => {
  let string3 = "a";
  for (let i = 0; i < buf.length; i++) {
    string3 += String.fromCharCode(buf[i]);
  }
  return string3;
}, (str) => {
  str = str.substring(1);
  const buf = allocUnsafe(str.length);
  for (let i = 0; i < str.length; i++) {
    buf[i] = str.charCodeAt(i);
  }
  return buf;
});
var BASES = {
  utf8: string,
  "utf-8": string,
  hex: bases.base16,
  latin1: ascii,
  ascii,
  binary: ascii,
  ...bases
};
var bases_default = BASES;

// node_modules/.pnpm/uint8arrays@5.1.1/node_modules/uint8arrays/dist/src/from-string.node.js
function fromString3(string3, encoding = "utf8") {
  const base3 = bases_default[encoding];
  if (base3 == null) {
    throw new Error(`Unsupported encoding "${encoding}"`);
  }
  if (encoding === "utf8" || encoding === "utf-8") {
    return asUint8Array(Buffer4.from(string3, "utf-8"));
  }
  return base3.decoder.decode(`${base3.prefix}${string3}`);
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/utils/pool.js
function pool(size) {
  const SIZE = size ?? 8192;
  const MAX = SIZE >>> 1;
  let slab;
  let offset = SIZE;
  return function poolAlloc(size2) {
    if (size2 < 1 || size2 > MAX) {
      return allocUnsafe(size2);
    }
    if (offset + size2 > SIZE) {
      slab = allocUnsafe(SIZE);
      offset = 0;
    }
    const buf = slab.subarray(offset, offset += size2);
    if ((offset & 7) !== 0) {
      offset = (offset | 7) + 1;
    }
    return buf;
  };
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/utils/writer.js
var Op = class {
  /**
   * Function to call
   */
  fn;
  /**
   * Value byte length
   */
  len;
  /**
   * Next operation
   */
  next;
  /**
   * Value to write
   */
  val;
  constructor(fn, len, val) {
    this.fn = fn;
    this.len = len;
    this.next = void 0;
    this.val = val;
  }
};
function noop() {
}
var State = class {
  /**
   * Current head
   */
  head;
  /**
   * Current tail
   */
  tail;
  /**
   * Current buffer length
   */
  len;
  /**
   * Next state
   */
  next;
  constructor(writer) {
    this.head = writer.head;
    this.tail = writer.tail;
    this.len = writer.len;
    this.next = writer.states;
  }
};
var bufferPool = pool();
function alloc2(size) {
  if (globalThis.Buffer != null) {
    return allocUnsafe(size);
  }
  return bufferPool(size);
}
var Uint8ArrayWriter = class {
  /**
   * Current length
   */
  len;
  /**
   * Operations head
   */
  head;
  /**
   * Operations tail
   */
  tail;
  /**
   * Linked forked states
   */
  states;
  constructor() {
    this.len = 0;
    this.head = new Op(noop, 0, 0);
    this.tail = this.head;
    this.states = null;
  }
  /**
   * Pushes a new operation to the queue
   */
  _push(fn, len, val) {
    this.tail = this.tail.next = new Op(fn, len, val);
    this.len += len;
    return this;
  }
  /**
   * Writes an unsigned 32 bit value as a varint
   */
  uint32(value) {
    this.len += (this.tail = this.tail.next = new VarintOp((value = value >>> 0) < 128 ? 1 : value < 16384 ? 2 : value < 2097152 ? 3 : value < 268435456 ? 4 : 5, value)).len;
    return this;
  }
  /**
   * Writes a signed 32 bit value as a varint`
   */
  int32(value) {
    return value < 0 ? this._push(writeVarint64, 10, LongBits.fromNumber(value)) : this.uint32(value);
  }
  /**
   * Writes a 32 bit value as a varint, zig-zag encoded
   */
  sint32(value) {
    return this.uint32((value << 1 ^ value >> 31) >>> 0);
  }
  /**
   * Writes an unsigned 64 bit value as a varint
   */
  uint64(value) {
    const bits = LongBits.fromBigInt(value);
    return this._push(writeVarint64, bits.length(), bits);
  }
  /**
   * Writes an unsigned 64 bit value as a varint
   */
  uint64Number(value) {
    return this._push(encodeUint8Array, encodingLength2(value), value);
  }
  /**
   * Writes an unsigned 64 bit value as a varint
   */
  uint64String(value) {
    return this.uint64(BigInt(value));
  }
  /**
   * Writes a signed 64 bit value as a varint
   */
  int64(value) {
    return this.uint64(value);
  }
  /**
   * Writes a signed 64 bit value as a varint
   */
  int64Number(value) {
    return this.uint64Number(value);
  }
  /**
   * Writes a signed 64 bit value as a varint
   */
  int64String(value) {
    return this.uint64String(value);
  }
  /**
   * Writes a signed 64 bit value as a varint, zig-zag encoded
   */
  sint64(value) {
    const bits = LongBits.fromBigInt(value).zzEncode();
    return this._push(writeVarint64, bits.length(), bits);
  }
  /**
   * Writes a signed 64 bit value as a varint, zig-zag encoded
   */
  sint64Number(value) {
    const bits = LongBits.fromNumber(value).zzEncode();
    return this._push(writeVarint64, bits.length(), bits);
  }
  /**
   * Writes a signed 64 bit value as a varint, zig-zag encoded
   */
  sint64String(value) {
    return this.sint64(BigInt(value));
  }
  /**
   * Writes a boolish value as a varint
   */
  bool(value) {
    return this._push(writeByte, 1, value ? 1 : 0);
  }
  /**
   * Writes an unsigned 32 bit value as fixed 32 bits
   */
  fixed32(value) {
    return this._push(writeFixed32, 4, value >>> 0);
  }
  /**
   * Writes a signed 32 bit value as fixed 32 bits
   */
  sfixed32(value) {
    return this.fixed32(value);
  }
  /**
   * Writes an unsigned 64 bit value as fixed 64 bits
   */
  fixed64(value) {
    const bits = LongBits.fromBigInt(value);
    return this._push(writeFixed32, 4, bits.lo)._push(writeFixed32, 4, bits.hi);
  }
  /**
   * Writes an unsigned 64 bit value as fixed 64 bits
   */
  fixed64Number(value) {
    const bits = LongBits.fromNumber(value);
    return this._push(writeFixed32, 4, bits.lo)._push(writeFixed32, 4, bits.hi);
  }
  /**
   * Writes an unsigned 64 bit value as fixed 64 bits
   */
  fixed64String(value) {
    return this.fixed64(BigInt(value));
  }
  /**
   * Writes a signed 64 bit value as fixed 64 bits
   */
  sfixed64(value) {
    return this.fixed64(value);
  }
  /**
   * Writes a signed 64 bit value as fixed 64 bits
   */
  sfixed64Number(value) {
    return this.fixed64Number(value);
  }
  /**
   * Writes a signed 64 bit value as fixed 64 bits
   */
  sfixed64String(value) {
    return this.fixed64String(value);
  }
  /**
   * Writes a float (32 bit)
   */
  float(value) {
    return this._push(writeFloatLE, 4, value);
  }
  /**
   * Writes a double (64 bit float).
   *
   * @function
   * @param {number} value - Value to write
   * @returns {Writer} `this`
   */
  double(value) {
    return this._push(writeDoubleLE, 8, value);
  }
  /**
   * Writes a sequence of bytes
   */
  bytes(value) {
    const len = value.length >>> 0;
    if (len === 0) {
      return this._push(writeByte, 1, 0);
    }
    return this.uint32(len)._push(writeBytes, len, value);
  }
  /**
   * Writes a string
   */
  string(value) {
    const len = length2(value);
    return len !== 0 ? this.uint32(len)._push(write, len, value) : this._push(writeByte, 1, 0);
  }
  /**
   * Forks this writer's state by pushing it to a stack.
   * Calling {@link Writer#reset|reset} or {@link Writer#ldelim|ldelim} resets the writer to the previous state.
   */
  fork() {
    this.states = new State(this);
    this.head = this.tail = new Op(noop, 0, 0);
    this.len = 0;
    return this;
  }
  /**
   * Resets this instance to the last state
   */
  reset() {
    if (this.states != null) {
      this.head = this.states.head;
      this.tail = this.states.tail;
      this.len = this.states.len;
      this.states = this.states.next;
    } else {
      this.head = this.tail = new Op(noop, 0, 0);
      this.len = 0;
    }
    return this;
  }
  /**
   * Resets to the last state and appends the fork state's current write length as a varint followed by its operations.
   */
  ldelim() {
    const head = this.head;
    const tail = this.tail;
    const len = this.len;
    this.reset().uint32(len);
    if (len !== 0) {
      this.tail.next = head.next;
      this.tail = tail;
      this.len += len;
    }
    return this;
  }
  /**
   * Finishes the write operation
   */
  finish() {
    let head = this.head.next;
    const buf = alloc2(this.len);
    let pos = 0;
    while (head != null) {
      head.fn(head.val, buf, pos);
      pos += head.len;
      head = head.next;
    }
    return buf;
  }
};
function writeByte(val, buf, pos) {
  buf[pos] = val & 255;
}
function writeVarint32(val, buf, pos) {
  while (val > 127) {
    buf[pos++] = val & 127 | 128;
    val >>>= 7;
  }
  buf[pos] = val;
}
var VarintOp = class extends Op {
  next;
  constructor(len, val) {
    super(writeVarint32, len, val);
    this.next = void 0;
  }
};
function writeVarint64(val, buf, pos) {
  while (val.hi !== 0) {
    buf[pos++] = val.lo & 127 | 128;
    val.lo = (val.lo >>> 7 | val.hi << 25) >>> 0;
    val.hi >>>= 7;
  }
  while (val.lo > 127) {
    buf[pos++] = val.lo & 127 | 128;
    val.lo = val.lo >>> 7;
  }
  buf[pos++] = val.lo;
}
function writeFixed32(val, buf, pos) {
  buf[pos] = val & 255;
  buf[pos + 1] = val >>> 8 & 255;
  buf[pos + 2] = val >>> 16 & 255;
  buf[pos + 3] = val >>> 24;
}
function writeBytes(val, buf, pos) {
  buf.set(val, pos);
}
if (globalThis.Buffer != null) {
  Uint8ArrayWriter.prototype.bytes = function(value) {
    const len = value.length >>> 0;
    this.uint32(len);
    if (len > 0) {
      this._push(writeBytesBuffer, len, value);
    }
    return this;
  };
  Uint8ArrayWriter.prototype.string = function(value) {
    const len = globalThis.Buffer.byteLength(value);
    this.uint32(len);
    if (len > 0) {
      this._push(writeStringBuffer, len, value);
    }
    return this;
  };
}
function writeBytesBuffer(val, buf, pos) {
  buf.set(val, pos);
}
function writeStringBuffer(val, buf, pos) {
  if (val.length < 40) {
    write(val, buf, pos);
  } else if (buf.utf8Write != null) {
    buf.utf8Write(val, pos);
  } else {
    buf.set(fromString3(val), pos);
  }
}
function createWriter() {
  return new Uint8ArrayWriter();
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/encode.js
function encodeMessage(message2, codec) {
  const w = createWriter();
  codec.encode(message2, w, {
    lengthDelimited: false
  });
  return w.finish();
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/codec.js
var CODEC_TYPES;
(function(CODEC_TYPES2) {
  CODEC_TYPES2[CODEC_TYPES2["VARINT"] = 0] = "VARINT";
  CODEC_TYPES2[CODEC_TYPES2["BIT64"] = 1] = "BIT64";
  CODEC_TYPES2[CODEC_TYPES2["LENGTH_DELIMITED"] = 2] = "LENGTH_DELIMITED";
  CODEC_TYPES2[CODEC_TYPES2["START_GROUP"] = 3] = "START_GROUP";
  CODEC_TYPES2[CODEC_TYPES2["END_GROUP"] = 4] = "END_GROUP";
  CODEC_TYPES2[CODEC_TYPES2["BIT32"] = 5] = "BIT32";
})(CODEC_TYPES || (CODEC_TYPES = {}));
function createCodec2(name5, type, encode11, decode13) {
  return {
    name: name5,
    type,
    encode: encode11,
    decode: decode13
  };
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/codecs/enum.js
function enumeration(v) {
  function findValue(val) {
    if (v[val.toString()] == null) {
      throw new Error("Invalid enum value");
    }
    return v[val];
  }
  const encode11 = function enumEncode(val, writer) {
    const enumValue = findValue(val);
    writer.int32(enumValue);
  };
  const decode13 = function enumDecode(reader) {
    const val = reader.int32();
    return findValue(val);
  };
  return createCodec2("enum", CODEC_TYPES.VARINT, encode11, decode13);
}

// node_modules/.pnpm/protons-runtime@5.6.0/node_modules/protons-runtime/dist/src/codecs/message.js
function message(encode11, decode13) {
  return createCodec2("message", CODEC_TYPES.LENGTH_DELIMITED, encode11, decode13);
}

// node_modules/.pnpm/ipfs-unixfs@11.2.5/node_modules/ipfs-unixfs/dist/src/unixfs.js
var Data;
(function(Data2) {
  let DataType;
  (function(DataType2) {
    DataType2["Raw"] = "Raw";
    DataType2["Directory"] = "Directory";
    DataType2["File"] = "File";
    DataType2["Metadata"] = "Metadata";
    DataType2["Symlink"] = "Symlink";
    DataType2["HAMTShard"] = "HAMTShard";
  })(DataType = Data2.DataType || (Data2.DataType = {}));
  let __DataTypeValues;
  (function(__DataTypeValues2) {
    __DataTypeValues2[__DataTypeValues2["Raw"] = 0] = "Raw";
    __DataTypeValues2[__DataTypeValues2["Directory"] = 1] = "Directory";
    __DataTypeValues2[__DataTypeValues2["File"] = 2] = "File";
    __DataTypeValues2[__DataTypeValues2["Metadata"] = 3] = "Metadata";
    __DataTypeValues2[__DataTypeValues2["Symlink"] = 4] = "Symlink";
    __DataTypeValues2[__DataTypeValues2["HAMTShard"] = 5] = "HAMTShard";
  })(__DataTypeValues || (__DataTypeValues = {}));
  (function(DataType2) {
    DataType2.codec = () => {
      return enumeration(__DataTypeValues);
    };
  })(DataType = Data2.DataType || (Data2.DataType = {}));
  let _codec;
  Data2.codec = () => {
    if (_codec == null) {
      _codec = message((obj, w, opts = {}) => {
        if (opts.lengthDelimited !== false) {
          w.fork();
        }
        if (obj.Type != null) {
          w.uint32(8);
          Data2.DataType.codec().encode(obj.Type, w);
        }
        if (obj.Data != null) {
          w.uint32(18);
          w.bytes(obj.Data);
        }
        if (obj.filesize != null) {
          w.uint32(24);
          w.uint64(obj.filesize);
        }
        if (obj.blocksizes != null) {
          for (const value of obj.blocksizes) {
            w.uint32(32);
            w.uint64(value);
          }
        }
        if (obj.hashType != null) {
          w.uint32(40);
          w.uint64(obj.hashType);
        }
        if (obj.fanout != null) {
          w.uint32(48);
          w.uint64(obj.fanout);
        }
        if (obj.mode != null) {
          w.uint32(56);
          w.uint32(obj.mode);
        }
        if (obj.mtime != null) {
          w.uint32(66);
          UnixTime.codec().encode(obj.mtime, w);
        }
        if (opts.lengthDelimited !== false) {
          w.ldelim();
        }
      }, (reader, length4) => {
        const obj = {
          blocksizes: []
        };
        const end = length4 == null ? reader.len : reader.pos + length4;
        while (reader.pos < end) {
          const tag = reader.uint32();
          switch (tag >>> 3) {
            case 1:
              obj.Type = Data2.DataType.codec().decode(reader);
              break;
            case 2:
              obj.Data = reader.bytes();
              break;
            case 3:
              obj.filesize = reader.uint64();
              break;
            case 4:
              obj.blocksizes.push(reader.uint64());
              break;
            case 5:
              obj.hashType = reader.uint64();
              break;
            case 6:
              obj.fanout = reader.uint64();
              break;
            case 7:
              obj.mode = reader.uint32();
              break;
            case 8:
              obj.mtime = UnixTime.codec().decode(reader, reader.uint32());
              break;
            default:
              reader.skipType(tag & 7);
              break;
          }
        }
        return obj;
      });
    }
    return _codec;
  };
  Data2.encode = (obj) => {
    return encodeMessage(obj, Data2.codec());
  };
  Data2.decode = (buf) => {
    return decodeMessage(buf, Data2.codec());
  };
})(Data || (Data = {}));
var UnixTime;
(function(UnixTime2) {
  let _codec;
  UnixTime2.codec = () => {
    if (_codec == null) {
      _codec = message((obj, w, opts = {}) => {
        if (opts.lengthDelimited !== false) {
          w.fork();
        }
        if (obj.Seconds != null) {
          w.uint32(8);
          w.int64(obj.Seconds);
        }
        if (obj.FractionalNanoseconds != null) {
          w.uint32(21);
          w.fixed32(obj.FractionalNanoseconds);
        }
        if (opts.lengthDelimited !== false) {
          w.ldelim();
        }
      }, (reader, length4) => {
        const obj = {};
        const end = length4 == null ? reader.len : reader.pos + length4;
        while (reader.pos < end) {
          const tag = reader.uint32();
          switch (tag >>> 3) {
            case 1:
              obj.Seconds = reader.int64();
              break;
            case 2:
              obj.FractionalNanoseconds = reader.fixed32();
              break;
            default:
              reader.skipType(tag & 7);
              break;
          }
        }
        return obj;
      });
    }
    return _codec;
  };
  UnixTime2.encode = (obj) => {
    return encodeMessage(obj, UnixTime2.codec());
  };
  UnixTime2.decode = (buf) => {
    return decodeMessage(buf, UnixTime2.codec());
  };
})(UnixTime || (UnixTime = {}));
var Metadata;
(function(Metadata2) {
  let _codec;
  Metadata2.codec = () => {
    if (_codec == null) {
      _codec = message((obj, w, opts = {}) => {
        if (opts.lengthDelimited !== false) {
          w.fork();
        }
        if (obj.MimeType != null) {
          w.uint32(10);
          w.string(obj.MimeType);
        }
        if (opts.lengthDelimited !== false) {
          w.ldelim();
        }
      }, (reader, length4) => {
        const obj = {};
        const end = length4 == null ? reader.len : reader.pos + length4;
        while (reader.pos < end) {
          const tag = reader.uint32();
          switch (tag >>> 3) {
            case 1:
              obj.MimeType = reader.string();
              break;
            default:
              reader.skipType(tag & 7);
              break;
          }
        }
        return obj;
      });
    }
    return _codec;
  };
  Metadata2.encode = (obj) => {
    return encodeMessage(obj, Metadata2.codec());
  };
  Metadata2.decode = (buf) => {
    return decodeMessage(buf, Metadata2.codec());
  };
})(Metadata || (Metadata = {}));

// node_modules/.pnpm/ipfs-unixfs@11.2.5/node_modules/ipfs-unixfs/dist/src/index.js
var types = {
  Raw: "raw",
  Directory: "directory",
  File: "file",
  Metadata: "metadata",
  Symlink: "symlink",
  HAMTShard: "hamt-sharded-directory"
};
var dirTypes = [
  "directory",
  "hamt-sharded-directory"
];
var DEFAULT_FILE_MODE = parseInt("0644", 8);
var DEFAULT_DIRECTORY_MODE = parseInt("0755", 8);
var MAX_FANOUT = BigInt(1 << 10);
var UnixFS = class _UnixFS {
  /**
   * Decode from protobuf https://github.com/ipfs/specs/blob/master/UNIXFS.md
   */
  static unmarshal(marshaled) {
    const message2 = Data.decode(marshaled);
    if (message2.fanout != null && message2.fanout > MAX_FANOUT) {
      throw new InvalidUnixFSMessageError(`Fanout size was too large - ${message2.fanout} > ${MAX_FANOUT}`);
    }
    const data = new _UnixFS({
      type: types[message2.Type != null ? message2.Type.toString() : "File"],
      data: message2.Data,
      blockSizes: message2.blocksizes,
      mode: message2.mode,
      mtime: message2.mtime != null ? {
        secs: message2.mtime.Seconds ?? 0n,
        nsecs: message2.mtime.FractionalNanoseconds
      } : void 0,
      fanout: message2.fanout
    });
    data._originalMode = message2.mode ?? 0;
    return data;
  }
  type;
  data;
  blockSizes;
  hashType;
  fanout;
  mtime;
  _mode;
  _originalMode;
  constructor(options = {
    type: "file"
  }) {
    const { type, data, blockSizes, hashType, fanout, mtime, mode } = options;
    if (type != null && !Object.values(types).includes(type)) {
      throw new InvalidTypeError("Type: " + type + " is not valid");
    }
    this.type = type ?? "file";
    this.data = data;
    this.hashType = hashType;
    this.fanout = fanout;
    this.blockSizes = blockSizes ?? [];
    this._originalMode = 0;
    this.mode = mode;
    this.mtime = mtime;
  }
  set mode(mode) {
    if (mode == null) {
      this._mode = this.isDirectory() ? DEFAULT_DIRECTORY_MODE : DEFAULT_FILE_MODE;
    } else {
      this._mode = mode & 4095;
    }
  }
  get mode() {
    return this._mode;
  }
  isDirectory() {
    return dirTypes.includes(this.type);
  }
  addBlockSize(size) {
    this.blockSizes.push(size);
  }
  removeBlockSize(index) {
    this.blockSizes.splice(index, 1);
  }
  /**
   * Returns `0n` for directories or `data.length + sum(blockSizes)` for everything else
   */
  fileSize() {
    if (this.isDirectory()) {
      return 0n;
    }
    let sum = 0n;
    this.blockSizes.forEach((size) => {
      sum += size;
    });
    if (this.data != null) {
      sum += BigInt(this.data.length);
    }
    return sum;
  }
  /**
   * encode to protobuf Uint8Array
   */
  marshal() {
    let type;
    switch (this.type) {
      case "raw":
        type = Data.DataType.Raw;
        break;
      case "directory":
        type = Data.DataType.Directory;
        break;
      case "file":
        type = Data.DataType.File;
        break;
      case "metadata":
        type = Data.DataType.Metadata;
        break;
      case "symlink":
        type = Data.DataType.Symlink;
        break;
      case "hamt-sharded-directory":
        type = Data.DataType.HAMTShard;
        break;
      default:
        throw new InvalidTypeError(`Type: ${type} is not valid`);
    }
    let data = this.data;
    if (this.data == null || this.data.length === 0) {
      data = void 0;
    }
    let mode;
    if (this.mode != null) {
      mode = this._originalMode & 4294963200 | (this.mode ?? 0);
      if (mode === DEFAULT_FILE_MODE && !this.isDirectory()) {
        mode = void 0;
      }
      if (mode === DEFAULT_DIRECTORY_MODE && this.isDirectory()) {
        mode = void 0;
      }
    }
    let mtime;
    if (this.mtime != null) {
      mtime = {
        Seconds: this.mtime.secs,
        FractionalNanoseconds: this.mtime.nsecs
      };
    }
    return Data.encode({
      Type: type,
      Data: data,
      filesize: this.isDirectory() ? void 0 : this.fileSize(),
      blocksizes: this.blockSizes,
      hashType: this.hashType,
      fanout: this.fanout,
      mode,
      mtime
    });
  }
};

// node_modules/.pnpm/progress-events@1.1.0/node_modules/progress-events/dist/src/index.js
var CustomProgressEvent = class extends Event {
  type;
  detail;
  constructor(type, detail) {
    super(type);
    this.type = type;
    this.detail = detail;
  }
};

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/utils/persist.js
var persist = async (buffer, blockstore, options) => {
  if (options.codec == null) {
    options.codec = src_exports;
  }
  const multihash = await sha256.digest(buffer);
  const cid = CID2.create(options.cidVersion, options.codec.code, multihash);
  await blockstore.put(cid, buffer, options);
  return cid;
};

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/dag-builder/buffer-importer.js
function defaultBufferImporter(options) {
  return async function* bufferImporter(file, blockstore) {
    let bytesWritten = 0n;
    for await (let block of file.content) {
      yield async () => {
        let unixfs;
        const opts = {
          codec: src_exports,
          cidVersion: options.cidVersion,
          onProgress: options.onProgress
        };
        if (options.rawLeaves) {
          opts.codec = raw_exports;
          opts.cidVersion = 1;
        } else {
          unixfs = new UnixFS({
            type: options.leafType,
            data: block
          });
          block = encode3({
            Data: unixfs.marshal(),
            Links: []
          });
        }
        const cid = await persist(block, blockstore, opts);
        bytesWritten += BigInt(block.byteLength);
        options.onProgress?.(new CustomProgressEvent("unixfs:importer:progress:file:write", {
          bytesWritten,
          cid,
          path: file.path
        }));
        return {
          cid,
          unixfs,
          size: BigInt(block.length),
          block
        };
      };
    }
  };
}

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/errors.js
var InvalidContentError = class _InvalidContentError extends Error {
  static name = "InvalidContentError";
  static code = "ERR_INVALID_CONTENT";
  name = _InvalidContentError.name;
  code = _InvalidContentError.code;
  constructor(message2 = "Invalid content") {
    super(message2);
  }
};

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/dag-builder/dir.js
var defaultDirBuilder = async (dir, blockstore, options) => {
  const unixfs = new UnixFS({
    type: "directory",
    mtime: dir.mtime,
    mode: dir.mode
  });
  const block = encode3(prepare({ Data: unixfs.marshal() }));
  const cid = await persist(block, blockstore, options);
  const path = dir.path;
  return {
    cid,
    path,
    unixfs,
    size: BigInt(block.length),
    originalPath: dir.originalPath,
    block
  };
};

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/dag-builder/file.js
async function* buildFileBatch(file, blockstore, options) {
  let count = -1;
  let previous;
  for await (const entry of parallelBatch(options.bufferImporter(file, blockstore), options.blockWriteConcurrency)) {
    count++;
    if (count === 0) {
      previous = {
        ...entry,
        single: true
      };
      continue;
    } else if (count === 1 && previous != null) {
      yield {
        ...previous,
        block: void 0,
        single: void 0
      };
      previous = void 0;
    }
    yield {
      ...entry,
      block: void 0
    };
  }
  if (previous != null) {
    yield previous;
  }
}
function isSingleBlockImport(result) {
  return result.single === true;
}
var reduce = (file, blockstore, options) => {
  const reducer = async function(leaves) {
    if (leaves.length === 1 && isSingleBlockImport(leaves[0]) && options.reduceSingleLeafToSelf) {
      const leaf = leaves[0];
      let node2 = leaf.block;
      if (isSingleBlockImport(leaf) && (file.mtime !== void 0 || file.mode !== void 0)) {
        leaf.unixfs = new UnixFS({
          type: "file",
          mtime: file.mtime,
          mode: file.mode,
          data: leaf.block
        });
        node2 = { Data: leaf.unixfs.marshal(), Links: [] };
        leaf.block = encode3(prepare(node2));
        leaf.cid = await persist(leaf.block, blockstore, {
          ...options,
          cidVersion: options.cidVersion
        });
        leaf.size = BigInt(leaf.block.length);
      }
      options.onProgress?.(new CustomProgressEvent("unixfs:importer:progress:file:layout", {
        cid: leaf.cid,
        path: leaf.originalPath
      }));
      return {
        cid: leaf.cid,
        path: file.path,
        unixfs: leaf.unixfs,
        size: leaf.size,
        originalPath: leaf.originalPath
      };
    }
    const f = new UnixFS({
      type: "file",
      mtime: file.mtime,
      mode: file.mode
    });
    const links = leaves.filter((leaf) => {
      if (leaf.cid.code === code2 && leaf.size > 0) {
        return true;
      }
      if (leaf.unixfs != null && leaf.unixfs.data == null && leaf.unixfs.fileSize() > 0n) {
        return true;
      }
      return Boolean(leaf.unixfs?.data?.length);
    }).map((leaf) => {
      if (leaf.cid.code === code2) {
        f.addBlockSize(leaf.size);
        return {
          Name: "",
          Tsize: Number(leaf.size),
          Hash: leaf.cid
        };
      }
      if (leaf.unixfs?.data == null) {
        f.addBlockSize(leaf.unixfs?.fileSize() ?? 0n);
      } else {
        f.addBlockSize(BigInt(leaf.unixfs.data.length));
      }
      return {
        Name: "",
        Tsize: Number(leaf.size),
        Hash: leaf.cid
      };
    });
    const node = {
      Data: f.marshal(),
      Links: links
    };
    const block = encode3(prepare(node));
    const cid = await persist(block, blockstore, options);
    options.onProgress?.(new CustomProgressEvent("unixfs:importer:progress:file:layout", {
      cid,
      path: file.originalPath
    }));
    return {
      cid,
      path: file.path,
      unixfs: f,
      size: BigInt(block.length + node.Links.reduce((acc, curr) => acc + (curr.Tsize ?? 0), 0)),
      originalPath: file.originalPath,
      block
    };
  };
  return reducer;
};
var defaultFileBuilder = async (file, block, options) => {
  return options.layout(buildFileBatch(file, block, options), reduce(file, block, options));
};

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/dag-builder/index.js
function isIterable(thing) {
  return Symbol.iterator in thing;
}
function isAsyncIterable2(thing) {
  return Symbol.asyncIterator in thing;
}
function contentAsAsyncIterable(content) {
  try {
    if (content instanceof Uint8Array) {
      return (async function* () {
        yield content;
      })();
    } else if (isIterable(content)) {
      return (async function* () {
        yield* content;
      })();
    } else if (isAsyncIterable2(content)) {
      return content;
    }
  } catch {
    throw new InvalidContentError("Content was invalid");
  }
  throw new InvalidContentError("Content was invalid");
}
function defaultDagBuilder(options) {
  return async function* dagBuilder(source, blockstore) {
    for await (const entry of source) {
      let originalPath;
      if (entry.path != null) {
        originalPath = entry.path;
        entry.path = entry.path.split("/").filter((path) => path != null && path !== ".").join("/");
      }
      if (isFileCandidate(entry)) {
        const file = {
          path: entry.path,
          mtime: entry.mtime,
          mode: entry.mode,
          content: (async function* () {
            let bytesRead = 0n;
            for await (const chunk of options.chunker(options.chunkValidator(contentAsAsyncIterable(entry.content)))) {
              const currentChunkSize = BigInt(chunk.byteLength);
              bytesRead += currentChunkSize;
              options.onProgress?.(new CustomProgressEvent("unixfs:importer:progress:file:read", {
                bytesRead,
                chunkSize: currentChunkSize,
                path: entry.path
              }));
              yield chunk;
            }
          })(),
          originalPath
        };
        const fileBuilder = options.fileBuilder ?? defaultFileBuilder;
        yield async () => fileBuilder(file, blockstore, options);
      } else if (entry.path != null) {
        const dir = {
          path: entry.path,
          mtime: entry.mtime,
          mode: entry.mode,
          originalPath
        };
        const dirBuilder = options.dirBuilder ?? defaultDirBuilder;
        yield async () => dirBuilder(dir, blockstore, options);
      } else {
        throw new Error("Import candidate must have content or path or both");
      }
    }
  };
}
function isFileCandidate(entry) {
  return entry.content != null;
}

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/dag-builder/validate-chunks.js
var defaultChunkValidator = () => {
  return async function* validateChunks(source) {
    for await (const content of source) {
      if (content.length === void 0) {
        throw new InvalidContentError("Content was invalid");
      }
      if (typeof content === "string" || content instanceof String) {
        yield fromString3(content.toString());
      } else if (Array.isArray(content)) {
        yield Uint8Array.from(content);
      } else if (content instanceof Uint8Array) {
        yield content;
      } else {
        throw new InvalidContentError("Content was invalid");
      }
    }
  };
};

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/layout/balanced.js
var DEFAULT_MAX_CHILDREN_PER_NODE = 174;
function balanced(options) {
  const maxChildrenPerNode = options?.maxChildrenPerNode ?? DEFAULT_MAX_CHILDREN_PER_NODE;
  return async function balancedLayout(source, reduce2) {
    const roots = [];
    for await (const chunked of src_default(source, maxChildrenPerNode)) {
      roots.push(await reduce2(chunked));
    }
    if (roots.length > 1) {
      return balancedLayout(roots, reduce2);
    }
    return roots[0];
  };
}

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/dir.js
var Dir = class {
  options;
  root;
  dir;
  path;
  dirty;
  flat;
  parent;
  parentKey;
  unixfs;
  mode;
  mtime;
  cid;
  size;
  nodeSize;
  constructor(props, options) {
    this.options = options ?? {};
    this.root = props.root;
    this.dir = props.dir;
    this.path = props.path;
    this.dirty = props.dirty;
    this.flat = props.flat;
    this.parent = props.parent;
    this.parentKey = props.parentKey;
    this.unixfs = props.unixfs;
    this.mode = props.mode;
    this.mtime = props.mtime;
  }
};
var CID_V0 = CID2.parse("QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn");
var CID_V1 = CID2.parse("zdj7WbTaiJT1fgatdet9Ei9iDB5hdCxkbVyhyh8YTUnXMiwYi");

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/dir-flat.js
var DirFlat = class extends Dir {
  _children;
  constructor(props, options) {
    super(props, options);
    this._children = /* @__PURE__ */ new Map();
  }
  async put(name5, value) {
    this.cid = void 0;
    this.size = void 0;
    this.nodeSize = void 0;
    this._children.set(name5, value);
  }
  async get(name5) {
    return Promise.resolve(this._children.get(name5));
  }
  childCount() {
    return this._children.size;
  }
  directChildrenCount() {
    return this.childCount();
  }
  onlyChild() {
    return this._children.values().next().value;
  }
  *eachChildSeries() {
    for (const [key, child] of this._children.entries()) {
      yield {
        key,
        child
      };
    }
  }
  estimateNodeSize() {
    if (this.nodeSize !== void 0) {
      return this.nodeSize;
    }
    this.nodeSize = 0;
    for (const [name5, child] of this._children.entries()) {
      if (child.size != null && child.cid != null) {
        this.nodeSize += name5.length + (this.options.cidVersion === 1 ? CID_V1.bytes.byteLength : CID_V0.bytes.byteLength);
      }
    }
    return this.nodeSize;
  }
  async *flush(block) {
    const links = [];
    for (const [name5, child] of this._children.entries()) {
      let result = child;
      if (child instanceof Dir) {
        for await (const entry of child.flush(block)) {
          result = entry;
          yield entry;
        }
      }
      if (result.size != null && result.cid != null) {
        links.push({
          Name: name5,
          Tsize: Number(result.size),
          Hash: result.cid
        });
      }
    }
    const unixfs = new UnixFS({
      type: "directory",
      mtime: this.mtime,
      mode: this.mode
    });
    const node = { Data: unixfs.marshal(), Links: links };
    const buffer = encode3(prepare(node));
    const cid = await persist(buffer, block, this.options);
    const size = buffer.length + node.Links.reduce(
      /**
       * @param {number} acc
       * @param {PBLink} curr
       */
      (acc, curr) => acc + (curr.Tsize ?? 0),
      0
    );
    this.cid = cid;
    this.size = size;
    yield {
      cid,
      unixfs,
      path: this.path,
      size: BigInt(size)
    };
  }
};

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/hashes/hasher.js
var DEFAULT_MIN_DIGEST_LENGTH2 = 20;
function from4({ name: name5, code: code5, encode: encode11, minDigestLength, maxDigestLength }) {
  return new Hasher2(name5, code5, encode11, minDigestLength, maxDigestLength);
}
var Hasher2 = class {
  name;
  code;
  encode;
  minDigestLength;
  maxDigestLength;
  constructor(name5, code5, encode11, minDigestLength, maxDigestLength) {
    this.name = name5;
    this.code = code5;
    this.encode = encode11;
    this.minDigestLength = minDigestLength ?? DEFAULT_MIN_DIGEST_LENGTH2;
    this.maxDigestLength = maxDigestLength;
  }
  digest(input, options) {
    if (options?.truncate != null) {
      if (options.truncate < this.minDigestLength) {
        throw new Error(`Invalid truncate option, must be greater than or equal to ${this.minDigestLength}`);
      }
      if (this.maxDigestLength != null && options.truncate > this.maxDigestLength) {
        throw new Error(`Invalid truncate option, must be less than or equal to ${this.maxDigestLength}`);
      }
    }
    if (input instanceof Uint8Array) {
      const result = this.encode(input);
      if (result instanceof Uint8Array) {
        return createDigest2(result, this.code, options?.truncate);
      }
      return result.then((digest3) => createDigest2(digest3, this.code, options?.truncate));
    } else {
      throw Error("Unknown type, must be binary type");
    }
  }
};
function createDigest2(digest3, code5, truncate) {
  if (truncate != null && truncate !== digest3.byteLength) {
    if (truncate > digest3.byteLength) {
      throw new Error(`Invalid truncate option, must be less than or equal to ${digest3.byteLength}`);
    }
    digest3 = digest3.subarray(0, truncate);
  }
  return create(code5, digest3);
}

// node_modules/.pnpm/@multiformats+murmur3@2.2.8/node_modules/@multiformats/murmur3/src/vendor/murmur.js
function add64(a, b) {
  const lo = a.lo + b.lo >>> 0;
  const hi = a.hi + b.hi + (lo < a.lo ? 1 : 0) >>> 0;
  return { lo, hi };
}
function add32(a, b) {
  return a + b >>> 0;
}
function mul64(a, b) {
  const al = a.lo & 65535;
  const ah = a.lo >>> 16;
  const bl = b.lo & 65535;
  const bh = b.lo >>> 16;
  const p0 = al * bl;
  const p1 = al * bh;
  const p2 = ah * bl;
  const p3 = ah * bh;
  const lo1 = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535) >>> 0;
  const lo = (lo1 << 16 | p0 & 65535) >>> 0;
  const hi0 = p3 + (p1 >>> 16) + (p2 >>> 16) + (lo1 >>> 16);
  const hi1 = Math.imul(a.lo, b.hi);
  const hi2 = Math.imul(a.hi, b.lo);
  const hi = hi0 + hi1 + hi2 >>> 0;
  return { lo, hi };
}
function mul32(a, b) {
  return Math.imul(a, b) >>> 0;
}
function rotl64(x, n) {
  if (n === 0) {
    return x;
  }
  if (n === 32) {
    return { lo: x.hi, hi: x.lo };
  }
  if (n < 32) {
    const lo2 = (x.lo << n | x.hi >>> 32 - n) >>> 0;
    const hi2 = (x.hi << n | x.lo >>> 32 - n) >>> 0;
    return { lo: lo2, hi: hi2 };
  }
  n -= 32;
  const lo = (x.hi << n | x.lo >>> 32 - n) >>> 0;
  const hi = (x.lo << n | x.hi >>> 32 - n) >>> 0;
  return { lo, hi };
}
function xor64(a, b) {
  return { lo: (a.lo ^ b.lo) >>> 0, hi: (a.hi ^ b.hi) >>> 0 };
}
function shr64(x, n) {
  if (n === 0) {
    return x;
  }
  if (n < 32) {
    const lo = (x.lo >>> n | x.hi << 32 - n) >>> 0;
    const hi = x.hi >>> n;
    return { lo, hi };
  }
  return { lo: x.hi >>> n - 32, hi: 0 };
}
function u64(lo, hi) {
  return { lo: lo >>> 0, hi: hi >>> 0 };
}
function rotl32(x, r) {
  return (x << r | x >>> 32 - r) >>> 0;
}
function getBlock64(key, i) {
  const offset = i * 8;
  const lo = key[offset] | key[offset + 1] << 8 | key[offset + 2] << 16 | key[offset + 3] << 24;
  const hi = key[offset + 4] | key[offset + 5] << 8 | key[offset + 6] << 16 | key[offset + 7] << 24;
  return { lo: lo >>> 0, hi: hi >>> 0 };
}
function getBlock32(key, i) {
  const offset = i * 4;
  return (key[offset] | key[offset + 1] << 8 | key[offset + 2] << 16 | key[offset + 3] << 24) >>> 0;
}
function fmix64(k) {
  k = xor64(k, shr64(k, 33));
  k = mul64(k, u64(3981806797, 4283543511));
  k = xor64(k, shr64(k, 33));
  k = mul64(k, u64(444984403, 3301882366));
  k = xor64(k, shr64(k, 33));
  return k;
}
function fmix32(k) {
  k ^= k >>> 16;
  k = mul32(k, 2246822507);
  k ^= k >>> 13;
  k = mul32(k, 3266489909);
  k ^= k >>> 16;
  return k;
}
function murmurHash3_x64_128(key, seed = 0) {
  let h1 = u64(seed, 0);
  let h2 = u64(seed, 0);
  const length4 = key.length;
  const blocks = Math.floor(length4 / 16);
  const c1 = u64(289559509, 2277735313);
  const c2 = u64(658871167, 1291169091);
  for (let i = 0; i < blocks; i++) {
    let k12 = getBlock64(key, i * 2);
    let k22 = getBlock64(key, i * 2 + 1);
    k12 = mul64(k12, c1);
    k12 = rotl64(k12, 31);
    k12 = mul64(k12, c2);
    h1 = xor64(h1, k12);
    h1 = rotl64(h1, 27);
    h1 = add64(h1, h2);
    h1 = add64(mul64(h1, u64(5, 0)), u64(1390208809, 0));
    k22 = mul64(k22, c2);
    k22 = rotl64(k22, 33);
    k22 = mul64(k22, c1);
    h2 = xor64(h2, k22);
    h2 = rotl64(h2, 31);
    h2 = add64(h2, h1);
    h2 = add64(mul64(h2, u64(5, 0)), u64(944331445, 0));
  }
  let k1 = u64(0, 0);
  let k2 = u64(0, 0);
  const tail = key.slice(blocks * 16);
  switch (tail.length) {
    case 15:
      k2 = xor64(k2, u64(0, tail[14] << 16));
    // fallthrough
    case 14:
      k2 = xor64(k2, u64(0, tail[13] << 8));
    // fallthrough
    case 13:
      k2 = xor64(k2, u64(0, tail[12]));
    // fallthrough
    case 12:
      k2 = xor64(k2, u64(tail[11] << 24, 0));
    // fallthrough
    case 11:
      k2 = xor64(k2, u64(tail[10] << 16, 0));
    // fallthrough
    case 10:
      k2 = xor64(k2, u64(tail[9] << 8, 0));
    // fallthrough
    case 9:
      k2 = xor64(k2, u64(tail[8], 0));
      k2 = mul64(k2, c2);
      k2 = rotl64(k2, 33);
      k2 = mul64(k2, c1);
      h2 = xor64(h2, k2);
    // fallthrough
    case 8:
      k1 = xor64(k1, u64(0, tail[7] << 24));
    // fallthrough
    case 7:
      k1 = xor64(k1, u64(0, tail[6] << 16));
    // fallthrough
    case 6:
      k1 = xor64(k1, u64(0, tail[5] << 8));
    // fallthrough
    case 5:
      k1 = xor64(k1, u64(0, tail[4]));
    // fallthrough
    case 4:
      k1 = xor64(k1, u64(tail[3] << 24, 0));
    // fallthrough
    case 3:
      k1 = xor64(k1, u64(tail[2] << 16, 0));
    // fallthrough
    case 2:
      k1 = xor64(k1, u64(tail[1] << 8, 0));
    // fallthrough
    case 1:
      k1 = xor64(k1, u64(tail[0], 0));
      k1 = mul64(k1, c1);
      k1 = rotl64(k1, 31);
      k1 = mul64(k1, c2);
      h1 = xor64(h1, k1);
  }
  const len642 = u64(length4, 0);
  h1 = xor64(h1, len642);
  h2 = xor64(h2, len642);
  h1 = add64(h1, h2);
  h2 = add64(h2, h1);
  h1 = fmix64(h1);
  h2 = fmix64(h2);
  h1 = add64(h1, h2);
  h2 = add64(h2, h1);
  return new Uint8Array([
    h1.hi >>> 24 & 255,
    h1.hi >>> 16 & 255,
    h1.hi >>> 8 & 255,
    h1.hi & 255,
    h1.lo >>> 24 & 255,
    h1.lo >>> 16 & 255,
    h1.lo >>> 8 & 255,
    h1.lo & 255,
    h2.hi >>> 24 & 255,
    h2.hi >>> 16 & 255,
    h2.hi >>> 8 & 255,
    h2.hi & 255,
    h2.lo >>> 24 & 255,
    h2.lo >>> 16 & 255,
    h2.lo >>> 8 & 255,
    h2.lo & 255
  ]);
}
function murmurHash3_x86_32(key, seed = 0) {
  let h1 = seed >>> 0;
  const length4 = key.length;
  const blocks = Math.floor(length4 / 4);
  const c1 = 3432918353;
  const c2 = 461845907;
  for (let i = 0; i < blocks; i++) {
    let k12 = getBlock32(key, i);
    k12 = mul32(k12, c1);
    k12 = rotl32(k12, 15);
    k12 = mul32(k12, c2);
    h1 ^= k12;
    h1 = rotl32(h1, 13);
    h1 = add32(mul32(h1, 5), 3864292196);
  }
  const tail = key.slice(blocks * 4);
  let k1 = 0;
  switch (tail.length) {
    case 3:
      k1 ^= tail[2] << 16;
    // fallthrough
    case 2:
      k1 ^= tail[1] << 8;
    // fallthrough
    case 1:
      k1 ^= tail[0];
      k1 = mul32(k1, c1);
      k1 = rotl32(k1, 15);
      k1 = mul32(k1, c2);
      h1 ^= k1;
  }
  h1 ^= length4;
  h1 = fmix32(h1);
  return h1;
}

// node_modules/.pnpm/@multiformats+murmur3@2.2.8/node_modules/@multiformats/murmur3/src/index.js
function fromNumberTo32BitBuf(number) {
  const bytes = new Array(4);
  for (let i = 0; i < 4; i++) {
    bytes[i] = number & 255;
    number = number >> 8;
  }
  return new Uint8Array(bytes);
}
var murmur332 = from4({
  name: "murmur3-32",
  code: 35,
  encode: (input) => fromNumberTo32BitBuf(murmurHash3_x86_32(input))
});
var murmur3128 = from4({
  name: "murmur3-128",
  code: 34,
  encode: (input) => murmurHash3_x64_128(input)
});
var murmur364 = from4({
  name: "murmur3-x64-64",
  code: 34,
  encode: (input) => murmurHash3_x64_128(input).subarray(0, 8)
});

// node_modules/.pnpm/hamt-sharding@3.0.8/node_modules/hamt-sharding/dist/src/bucket.js
var import_sparse_array = __toESM(require_sparse_array(), 1);

// node_modules/.pnpm/uint8arrays@6.1.1/node_modules/uint8arrays/dist/src/from-string.node.js
import { Buffer as Buffer6 } from "node:buffer";

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base10.js
var base10_exports2 = {};
__export(base10_exports2, {
  base10: () => base102
});
var base102 = baseX({
  prefix: "9",
  name: "base10",
  alphabet: "0123456789"
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base16.js
var base16_exports2 = {};
__export(base16_exports2, {
  base16: () => base162,
  base16upper: () => base16upper2
});
var base162 = rfc4648({
  prefix: "f",
  name: "base16",
  alphabet: "0123456789abcdef",
  bitsPerChar: 4,
  caseInsensitive: true
});
var base16upper2 = rfc4648({
  prefix: "F",
  name: "base16upper",
  alphabet: "0123456789ABCDEF",
  bitsPerChar: 4,
  caseInsensitive: true
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base2.js
var base2_exports2 = {};
__export(base2_exports2, {
  base2: () => base23
});
var base23 = rfc4648({
  prefix: "0",
  name: "base2",
  alphabet: "01",
  bitsPerChar: 1
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base256emoji.js
var base256emoji_exports2 = {};
__export(base256emoji_exports2, {
  base256emoji: () => base256emoji2
});
var alphabet2 = Array.from("\u{1F680}\u{1FA90}\u2604\u{1F6F0}\u{1F30C}\u{1F311}\u{1F312}\u{1F313}\u{1F314}\u{1F315}\u{1F316}\u{1F317}\u{1F318}\u{1F30D}\u{1F30F}\u{1F30E}\u{1F409}\u2600\u{1F4BB}\u{1F5A5}\u{1F4BE}\u{1F4BF}\u{1F602}\u2764\u{1F60D}\u{1F923}\u{1F60A}\u{1F64F}\u{1F495}\u{1F62D}\u{1F618}\u{1F44D}\u{1F605}\u{1F44F}\u{1F601}\u{1F525}\u{1F970}\u{1F494}\u{1F496}\u{1F499}\u{1F622}\u{1F914}\u{1F606}\u{1F644}\u{1F4AA}\u{1F609}\u263A\u{1F44C}\u{1F917}\u{1F49C}\u{1F614}\u{1F60E}\u{1F607}\u{1F339}\u{1F926}\u{1F389}\u{1F49E}\u270C\u2728\u{1F937}\u{1F631}\u{1F60C}\u{1F338}\u{1F64C}\u{1F60B}\u{1F497}\u{1F49A}\u{1F60F}\u{1F49B}\u{1F642}\u{1F493}\u{1F929}\u{1F604}\u{1F600}\u{1F5A4}\u{1F603}\u{1F4AF}\u{1F648}\u{1F447}\u{1F3B6}\u{1F612}\u{1F92D}\u2763\u{1F61C}\u{1F48B}\u{1F440}\u{1F62A}\u{1F611}\u{1F4A5}\u{1F64B}\u{1F61E}\u{1F629}\u{1F621}\u{1F92A}\u{1F44A}\u{1F973}\u{1F625}\u{1F924}\u{1F449}\u{1F483}\u{1F633}\u270B\u{1F61A}\u{1F61D}\u{1F634}\u{1F31F}\u{1F62C}\u{1F643}\u{1F340}\u{1F337}\u{1F63B}\u{1F613}\u2B50\u2705\u{1F97A}\u{1F308}\u{1F608}\u{1F918}\u{1F4A6}\u2714\u{1F623}\u{1F3C3}\u{1F490}\u2639\u{1F38A}\u{1F498}\u{1F620}\u261D\u{1F615}\u{1F33A}\u{1F382}\u{1F33B}\u{1F610}\u{1F595}\u{1F49D}\u{1F64A}\u{1F639}\u{1F5E3}\u{1F4AB}\u{1F480}\u{1F451}\u{1F3B5}\u{1F91E}\u{1F61B}\u{1F534}\u{1F624}\u{1F33C}\u{1F62B}\u26BD\u{1F919}\u2615\u{1F3C6}\u{1F92B}\u{1F448}\u{1F62E}\u{1F646}\u{1F37B}\u{1F343}\u{1F436}\u{1F481}\u{1F632}\u{1F33F}\u{1F9E1}\u{1F381}\u26A1\u{1F31E}\u{1F388}\u274C\u270A\u{1F44B}\u{1F630}\u{1F928}\u{1F636}\u{1F91D}\u{1F6B6}\u{1F4B0}\u{1F353}\u{1F4A2}\u{1F91F}\u{1F641}\u{1F6A8}\u{1F4A8}\u{1F92C}\u2708\u{1F380}\u{1F37A}\u{1F913}\u{1F619}\u{1F49F}\u{1F331}\u{1F616}\u{1F476}\u{1F974}\u25B6\u27A1\u2753\u{1F48E}\u{1F4B8}\u2B07\u{1F628}\u{1F31A}\u{1F98B}\u{1F637}\u{1F57A}\u26A0\u{1F645}\u{1F61F}\u{1F635}\u{1F44E}\u{1F932}\u{1F920}\u{1F927}\u{1F4CC}\u{1F535}\u{1F485}\u{1F9D0}\u{1F43E}\u{1F352}\u{1F617}\u{1F911}\u{1F30A}\u{1F92F}\u{1F437}\u260E\u{1F4A7}\u{1F62F}\u{1F486}\u{1F446}\u{1F3A4}\u{1F647}\u{1F351}\u2744\u{1F334}\u{1F4A3}\u{1F438}\u{1F48C}\u{1F4CD}\u{1F940}\u{1F922}\u{1F445}\u{1F4A1}\u{1F4A9}\u{1F450}\u{1F4F8}\u{1F47B}\u{1F910}\u{1F92E}\u{1F3BC}\u{1F975}\u{1F6A9}\u{1F34E}\u{1F34A}\u{1F47C}\u{1F48D}\u{1F4E3}\u{1F942}");
var alphabetBytesToChars2 = alphabet2.reduce((p, c, i) => {
  p[i] = c;
  return p;
}, []);
var alphabetCharsToBytes2 = alphabet2.reduce((p, c, i) => {
  const codePoint = c.codePointAt(0);
  if (codePoint == null) {
    throw new Error(`Invalid character: ${c}`);
  }
  p[codePoint] = i;
  return p;
}, []);
function encode9(data) {
  return data.reduce((p, c) => {
    p += alphabetBytesToChars2[c];
    return p;
  }, "");
}
function decode12(str) {
  const byts = [];
  for (const char of str) {
    const codePoint = char.codePointAt(0);
    if (codePoint == null) {
      throw new Error(`Invalid character: ${char}`);
    }
    const byt = alphabetCharsToBytes2[codePoint];
    if (byt == null) {
      throw new Error(`Non-base256emoji character: ${char}`);
    }
    byts.push(byt);
  }
  return new Uint8Array(byts);
}
var base256emoji2 = from({
  prefix: "\u{1F680}",
  name: "base256emoji",
  encode: encode9,
  decode: decode12
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base64.js
var base64_exports2 = {};
__export(base64_exports2, {
  base64: () => base642,
  base64pad: () => base64pad2,
  base64url: () => base64url2,
  base64urlpad: () => base64urlpad2
});
var base642 = rfc4648({
  prefix: "m",
  name: "base64",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
  bitsPerChar: 6
});
var base64pad2 = rfc4648({
  prefix: "M",
  name: "base64pad",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=",
  bitsPerChar: 6
});
var base64url2 = rfc4648({
  prefix: "u",
  name: "base64url",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
  bitsPerChar: 6
});
var base64urlpad2 = rfc4648({
  prefix: "U",
  name: "base64urlpad",
  alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_=",
  bitsPerChar: 6
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/base8.js
var base8_exports2 = {};
__export(base8_exports2, {
  base8: () => base82
});
var base82 = rfc4648({
  prefix: "7",
  name: "base8",
  alphabet: "01234567",
  bitsPerChar: 3
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/bases/identity.js
var identity_exports3 = {};
__export(identity_exports3, {
  identity: () => identity3
});
var identity3 = from({
  prefix: "\0",
  name: "identity",
  encode: (buf) => toString(coerce(buf)),
  decode: (str) => coerce(fromString(str))
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/codecs/json.js
var textEncoder4 = new TextEncoder();
var textDecoder3 = new TextDecoder();

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/hashes/identity.js
var identity_exports4 = {};
__export(identity_exports4, {
  identity: () => identity4
});
var code4 = 0;
var name4 = "identity";
var encode10 = coerce;
function digest2(input, options) {
  if (options?.truncate != null && options.truncate !== input.byteLength) {
    if (options.truncate < 0 || options.truncate > input.byteLength) {
      throw new Error(`Invalid truncate option, must be less than or equal to ${input.byteLength}`);
    }
    input = input.subarray(0, options.truncate);
  }
  return create(code4, encode10(input));
}
var identity4 = { code: code4, name: name4, encode: encode10, digest: digest2 };

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/hashes/sha2.js
var sha2_exports2 = {};
__export(sha2_exports2, {
  sha256: () => sha2562,
  sha512: () => sha5122
});
import crypto2 from "node:crypto";
var sha2562 = from4({
  name: "sha2-256",
  code: 18,
  encode: (input) => coerce(crypto2.createHash("sha256").update(input).digest())
});
var sha5122 = from4({
  name: "sha2-512",
  code: 19,
  encode: (input) => coerce(crypto2.createHash("sha512").update(input).digest())
});

// node_modules/.pnpm/multiformats@14.0.8/node_modules/multiformats/dist/src/basics.js
var bases2 = { ...identity_exports3, ...base2_exports2, ...base8_exports2, ...base10_exports2, ...base16_exports2, ...base32_exports, ...base36_exports, ...base58_exports, ...base64_exports2, ...base256emoji_exports2 };
var hashes2 = { ...sha2_exports2, ...identity_exports4 };

// node_modules/.pnpm/uint8arrays@6.1.1/node_modules/uint8arrays/dist/src/alloc.node.js
import { Buffer as Buffer5 } from "node:buffer";

// node_modules/.pnpm/uint8arrays@6.1.1/node_modules/uint8arrays/dist/src/util/as-uint8array.node.js
function asUint8Array2(buf) {
  if (buf.buffer instanceof ArrayBuffer) {
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const b = buf.slice();
  return new Uint8Array(b.buffer, 0, b.byteLength);
}

// node_modules/.pnpm/uint8arrays@6.1.1/node_modules/uint8arrays/dist/src/alloc.node.js
function allocUnsafe2(size = 0) {
  return asUint8Array2(Buffer5.allocUnsafe(size));
}

// node_modules/.pnpm/uint8arrays@6.1.1/node_modules/uint8arrays/dist/src/util/bases.js
function createCodec3(name5, prefix, encode11, decode13) {
  return {
    name: name5,
    prefix,
    encoder: {
      name: name5,
      prefix,
      encode: encode11
    },
    decoder: {
      decode: decode13
    }
  };
}
var string2 = createCodec3("utf8", "u", (buf) => {
  const decoder = new TextDecoder("utf8");
  return "u" + decoder.decode(buf);
}, (str) => {
  const encoder = new TextEncoder();
  return encoder.encode(str.substring(1));
});
var ascii2 = createCodec3("ascii", "a", (buf) => {
  let string3 = "a";
  for (let i = 0; i < buf.length; i++) {
    string3 += String.fromCharCode(buf[i]);
  }
  return string3;
}, (str) => {
  str = str.substring(1);
  const buf = allocUnsafe2(str.length);
  for (let i = 0; i < str.length; i++) {
    buf[i] = str.charCodeAt(i);
  }
  return buf;
});
var BASES2 = {
  utf8: string2,
  "utf-8": string2,
  hex: bases2.base16,
  latin1: ascii2,
  ascii: ascii2,
  binary: ascii2,
  ...bases2
};
var bases_default2 = BASES2;

// node_modules/.pnpm/uint8arrays@6.1.1/node_modules/uint8arrays/dist/src/from-string.node.js
function fromString4(string3, encoding = "utf8") {
  const base3 = bases_default2[encoding];
  if (base3 == null) {
    throw new Error(`Unsupported encoding "${encoding}"`);
  }
  if (encoding === "utf8" || encoding === "utf-8") {
    return asUint8Array2(Buffer6.from(string3, "utf-8"));
  }
  return base3.decoder.decode(`${base3.prefix}${string3}`);
}

// node_modules/.pnpm/hamt-sharding@3.0.8/node_modules/hamt-sharding/dist/src/bucket.js
var Bucket = class _Bucket {
  _options;
  _popCount;
  _parent;
  _posAtParent;
  _children;
  key;
  constructor(options, parent, posAtParent = 0) {
    this._options = options;
    this._popCount = 0;
    this._parent = parent;
    this._posAtParent = posAtParent;
    this._children = new import_sparse_array.default();
    this.key = null;
  }
  async put(key, value) {
    const place = await this._findNewBucketAndPos(key);
    place.bucket._putAt(place, key, value);
  }
  async get(key) {
    const child = await this._findChild(key);
    if (child != null) {
      return child.value;
    }
  }
  async del(key) {
    const place = await this._findPlace(key);
    const child = place.bucket._at(place.pos);
    if (child != null && child.key === key) {
      place.bucket._delAt(place.pos);
    }
  }
  leafCount() {
    const children = this._children.compactArray();
    return children.reduce((acc, child) => {
      if (child instanceof _Bucket) {
        return acc + child.leafCount();
      }
      return acc + 1;
    }, 0);
  }
  childrenCount() {
    return this._children.length;
  }
  onlyChild() {
    return this._children.get(0);
  }
  *eachLeafSeries() {
    const children = this._children.compactArray();
    for (const child of children) {
      if (child instanceof _Bucket) {
        yield* child.eachLeafSeries();
      } else {
        yield child;
      }
    }
  }
  serialize(map, reduce2) {
    const acc = [];
    return reduce2(this._children.reduce((acc2, child, index) => {
      if (child != null) {
        if (child instanceof _Bucket) {
          acc2.push(child.serialize(map, reduce2));
        } else {
          acc2.push(map(child, index));
        }
      }
      return acc2;
    }, acc));
  }
  async asyncTransform(asyncMap, asyncReduce) {
    return asyncTransformBucket(this, asyncMap, asyncReduce);
  }
  toJSON() {
    return this.serialize(mapNode, reduceNodes);
  }
  prettyPrint() {
    return JSON.stringify(this.toJSON(), null, "  ");
  }
  tableSize() {
    return Math.pow(2, this._options.bits);
  }
  async _findChild(key) {
    const result = await this._findPlace(key);
    const child = result.bucket._at(result.pos);
    if (child instanceof _Bucket) {
      return void 0;
    }
    if (child != null && child.key === key) {
      return child;
    }
  }
  async _findPlace(key) {
    const hashValue = this._options.hash(typeof key === "string" ? fromString4(key) : key);
    const index = await hashValue.take(this._options.bits);
    const child = this._children.get(index);
    if (child instanceof _Bucket) {
      return child._findPlace(hashValue);
    }
    return {
      bucket: this,
      pos: index,
      hash: hashValue,
      existingChild: child
    };
  }
  async _findNewBucketAndPos(key) {
    const place = await this._findPlace(key);
    if (place.existingChild != null && place.existingChild.key !== key) {
      const bucket = new _Bucket(this._options, place.bucket, place.pos);
      place.bucket._putObjectAt(place.pos, bucket);
      const newPlace = await bucket._findPlace(place.existingChild.hash);
      newPlace.bucket._putAt(newPlace, place.existingChild.key, place.existingChild.value);
      return bucket._findNewBucketAndPos(place.hash);
    }
    return place;
  }
  _putAt(place, key, value) {
    this._putObjectAt(place.pos, {
      key,
      value,
      hash: place.hash
    });
  }
  _putObjectAt(pos, object) {
    if (this._children.get(pos) == null) {
      this._popCount++;
    }
    this._children.set(pos, object);
  }
  _delAt(pos) {
    if (pos === -1) {
      throw new Error("Invalid position");
    }
    if (this._children.get(pos) != null) {
      this._popCount--;
    }
    this._children.unset(pos);
    this._level();
  }
  _level() {
    if (this._parent != null && this._popCount <= 1) {
      if (this._popCount === 1) {
        const onlyChild = this._children.find(exists);
        if (onlyChild != null && !(onlyChild instanceof _Bucket)) {
          const hash = onlyChild.hash;
          hash.untake(this._options.bits);
          const place = {
            pos: this._posAtParent,
            hash,
            bucket: this._parent
          };
          this._parent._putAt(place, onlyChild.key, onlyChild.value);
        }
      } else {
        this._parent._delAt(this._posAtParent);
      }
    }
  }
  _at(index) {
    return this._children.get(index);
  }
};
function exists(o) {
  return Boolean(o);
}
function mapNode(node, _) {
  return node.key;
}
function reduceNodes(nodes) {
  return nodes;
}
async function asyncTransformBucket(bucket, asyncMap, asyncReduce) {
  const output = [];
  for (const child of bucket._children.compactArray()) {
    if (child instanceof Bucket) {
      await asyncTransformBucket(child, asyncMap, asyncReduce);
    } else {
      const mappedChildren = await asyncMap(child);
      output.push({
        bitField: bucket._children.bitField(),
        children: mappedChildren
      });
    }
  }
  return asyncReduce(output);
}

// node_modules/.pnpm/uint8arrays@6.1.1/node_modules/uint8arrays/dist/src/concat.node.js
import { Buffer as Buffer7 } from "node:buffer";
function concat2(arrays, length4) {
  return asUint8Array2(Buffer7.concat(arrays, length4));
}

// node_modules/.pnpm/hamt-sharding@3.0.8/node_modules/hamt-sharding/dist/src/consumable-buffer.js
var START_MASKS = [
  255,
  254,
  252,
  248,
  240,
  224,
  192,
  128
];
var STOP_MASKS = [
  1,
  3,
  7,
  15,
  31,
  63,
  127,
  255
];
var ConsumableBuffer = class {
  _value;
  _currentBytePos;
  _currentBitPos;
  constructor(value) {
    this._value = value;
    this._currentBytePos = value.length - 1;
    this._currentBitPos = 7;
  }
  availableBits() {
    return this._currentBitPos + 1 + this._currentBytePos * 8;
  }
  totalBits() {
    return this._value.length * 8;
  }
  take(bits) {
    let pendingBits = bits;
    let result = 0;
    while (pendingBits > 0 && this._haveBits()) {
      const byte = this._value[this._currentBytePos];
      const availableBits = this._currentBitPos + 1;
      const taking = Math.min(availableBits, pendingBits);
      const value = byteBitsToInt(byte, availableBits - taking, taking);
      result = (result << taking) + value;
      pendingBits -= taking;
      this._currentBitPos -= taking;
      if (this._currentBitPos < 0) {
        this._currentBitPos = 7;
        this._currentBytePos--;
      }
    }
    return result;
  }
  untake(bits) {
    this._currentBitPos += bits;
    while (this._currentBitPos > 7) {
      this._currentBitPos -= 8;
      this._currentBytePos += 1;
    }
  }
  _haveBits() {
    return this._currentBytePos >= 0;
  }
};
function byteBitsToInt(byte, start, length4) {
  const mask = maskFor(start, length4);
  return (byte & mask) >>> start;
}
function maskFor(start, length4) {
  return START_MASKS[start] & STOP_MASKS[Math.min(length4 + start - 1, 7)];
}

// node_modules/.pnpm/hamt-sharding@3.0.8/node_modules/hamt-sharding/dist/src/consumable-hash.js
function wrapHash(hashFn) {
  function hashing(value) {
    if (value instanceof InfiniteHash) {
      return value;
    } else {
      return new InfiniteHash(value, hashFn);
    }
  }
  return hashing;
}
var InfiniteHash = class {
  _value;
  _hashFn;
  _depth;
  _availableBits;
  _currentBufferIndex;
  _buffers;
  constructor(value, hashFn) {
    if (!(value instanceof Uint8Array)) {
      throw new Error("can only hash Uint8Arrays");
    }
    this._value = value;
    this._hashFn = hashFn;
    this._depth = -1;
    this._availableBits = 0;
    this._currentBufferIndex = 0;
    this._buffers = [];
  }
  async take(bits) {
    let pendingBits = bits;
    while (this._availableBits < pendingBits) {
      await this._produceMoreBits();
    }
    let result = 0;
    while (pendingBits > 0) {
      const hash = this._buffers[this._currentBufferIndex];
      const available = Math.min(hash.availableBits(), pendingBits);
      const took = hash.take(available);
      result = (result << available) + took;
      pendingBits -= available;
      this._availableBits -= available;
      if (hash.availableBits() === 0) {
        this._currentBufferIndex++;
      }
    }
    return result;
  }
  untake(bits) {
    let pendingBits = bits;
    while (pendingBits > 0) {
      const hash = this._buffers[this._currentBufferIndex];
      const availableForUntake = Math.min(hash.totalBits() - hash.availableBits(), pendingBits);
      hash.untake(availableForUntake);
      pendingBits -= availableForUntake;
      this._availableBits += availableForUntake;
      if (this._currentBufferIndex > 0 && hash.totalBits() === hash.availableBits()) {
        this._depth--;
        this._currentBufferIndex--;
      }
    }
  }
  async _produceMoreBits() {
    this._depth++;
    const value = this._depth > 0 ? concat2([this._value, Uint8Array.from([this._depth])]) : this._value;
    const hashValue = await this._hashFn(value);
    const buffer = new ConsumableBuffer(hashValue);
    this._buffers.push(buffer);
    this._availableBits += buffer.availableBits();
  }
};

// node_modules/.pnpm/hamt-sharding@3.0.8/node_modules/hamt-sharding/dist/src/index.js
function createHAMT(options) {
  if (options == null || options.hashFn == null) {
    throw new Error("please define an options.hashFn");
  }
  const bucketOptions = {
    bits: options.bits ?? 8,
    hash: wrapHash(options.hashFn)
  };
  return new Bucket(bucketOptions);
}

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/dir-sharded.js
async function hamtHashFn(buf) {
  return (await murmur3128.encode(buf)).slice(0, 8).reverse();
}
var HAMT_HASH_CODE = BigInt(34);
var DEFAULT_FANOUT_BITS = 8;
var DirSharded = class extends Dir {
  _bucket;
  constructor(props, options) {
    super(props, options);
    this._bucket = createHAMT({
      hashFn: hamtHashFn,
      bits: options.shardFanoutBits ?? DEFAULT_FANOUT_BITS
    });
  }
  async put(name5, value) {
    this.cid = void 0;
    this.size = void 0;
    this.nodeSize = void 0;
    await this._bucket.put(name5, value);
  }
  async get(name5) {
    return this._bucket.get(name5);
  }
  childCount() {
    return this._bucket.leafCount();
  }
  directChildrenCount() {
    return this._bucket.childrenCount();
  }
  onlyChild() {
    return this._bucket.onlyChild();
  }
  *eachChildSeries() {
    for (const { key, value } of this._bucket.eachLeafSeries()) {
      yield {
        key,
        child: value
      };
    }
  }
  estimateNodeSize() {
    if (this.nodeSize !== void 0) {
      return this.nodeSize;
    }
    this.nodeSize = calculateSize(this._bucket, this, this.options);
    return this.nodeSize;
  }
  async *flush(blockstore) {
    for await (const entry of flush(this._bucket, blockstore, this, this.options)) {
      yield {
        ...entry,
        path: this.path
      };
    }
  }
};
var dir_sharded_default = DirSharded;
async function* flush(bucket, blockstore, shardRoot, options) {
  const children = bucket._children;
  const padLength = (bucket.tableSize() - 1).toString(16).length;
  const links = [];
  let childrenSize = 0n;
  for (let i = 0; i < children.length; i++) {
    const child = children.get(i);
    if (child == null) {
      continue;
    }
    const labelPrefix = i.toString(16).toUpperCase().padStart(padLength, "0");
    if (child instanceof Bucket) {
      let shard;
      for await (const subShard of flush(child, blockstore, null, options)) {
        shard = subShard;
      }
      if (shard == null) {
        throw new Error("Could not flush sharded directory, no subshard found");
      }
      links.push({
        Name: labelPrefix,
        Tsize: Number(shard.size),
        Hash: shard.cid
      });
      childrenSize += shard.size;
    } else if (isDir(child.value)) {
      const dir2 = child.value;
      let flushedDir;
      for await (const entry of dir2.flush(blockstore)) {
        flushedDir = entry;
        yield flushedDir;
      }
      if (flushedDir == null) {
        throw new Error("Did not flush dir");
      }
      const label = labelPrefix + child.key;
      links.push({
        Name: label,
        Tsize: Number(flushedDir.size),
        Hash: flushedDir.cid
      });
      childrenSize += flushedDir.size;
    } else {
      const value = child.value;
      if (value.cid == null) {
        continue;
      }
      const label = labelPrefix + child.key;
      const size2 = value.size;
      links.push({
        Name: label,
        Tsize: Number(size2),
        Hash: value.cid
      });
      childrenSize += BigInt(size2 ?? 0);
    }
  }
  const data = Uint8Array.from(children.bitField().reverse());
  const dir = new UnixFS({
    type: "hamt-sharded-directory",
    data,
    fanout: BigInt(bucket.tableSize()),
    hashType: HAMT_HASH_CODE,
    mtime: shardRoot?.mtime,
    mode: shardRoot?.mode
  });
  const node = {
    Data: dir.marshal(),
    Links: links
  };
  const buffer = encode3(prepare(node));
  const cid = await persist(buffer, blockstore, options);
  const size = BigInt(buffer.byteLength) + childrenSize;
  yield {
    cid,
    unixfs: dir,
    size
  };
}
function isDir(obj) {
  return typeof obj.flush === "function";
}
function calculateSize(bucket, shardRoot, options) {
  const children = bucket._children;
  const padLength = (bucket.tableSize() - 1).toString(16).length;
  const links = [];
  for (let i = 0; i < children.length; i++) {
    const child = children.get(i);
    if (child == null) {
      continue;
    }
    const labelPrefix = i.toString(16).toUpperCase().padStart(padLength, "0");
    if (child instanceof Bucket) {
      const size = calculateSize(child, null, options);
      links.push({
        Name: labelPrefix,
        Tsize: Number(size),
        Hash: options.cidVersion === 0 ? CID_V0 : CID_V1
      });
    } else if (typeof child.value.flush === "function") {
      const dir2 = child.value;
      const size = dir2.nodeSize();
      links.push({
        Name: labelPrefix + child.key,
        Tsize: Number(size),
        Hash: options.cidVersion === 0 ? CID_V0 : CID_V1
      });
    } else {
      const value = child.value;
      if (value.cid == null) {
        continue;
      }
      const label = labelPrefix + child.key;
      const size = value.size;
      links.push({
        Name: label,
        Tsize: Number(size),
        Hash: value.cid
      });
    }
  }
  const data = Uint8Array.from(children.bitField().reverse());
  const dir = new UnixFS({
    type: "hamt-sharded-directory",
    data,
    fanout: BigInt(bucket.tableSize()),
    hashType: HAMT_HASH_CODE,
    mtime: shardRoot?.mtime,
    mode: shardRoot?.mode
  });
  const buffer = encode3(prepare({
    Data: dir.marshal(),
    Links: links
  }));
  return buffer.length;
}

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/flat-to-shard.js
async function flatToShard(child, dir, threshold, options) {
  let newDir = dir;
  if (dir instanceof DirFlat && dir.estimateNodeSize() > threshold) {
    newDir = await convertToShard(dir, options);
  }
  const parent = newDir.parent;
  if (parent != null) {
    if (newDir !== dir) {
      if (child != null) {
        child.parent = newDir;
      }
      if (newDir.parentKey == null) {
        throw new Error("No parent key found");
      }
      await parent.put(newDir.parentKey, newDir);
    }
    return flatToShard(newDir, parent, threshold, options);
  }
  return newDir;
}
async function convertToShard(oldDir, options) {
  const newDir = new dir_sharded_default({
    root: oldDir.root,
    dir: true,
    parent: oldDir.parent,
    parentKey: oldDir.parentKey,
    path: oldDir.path,
    dirty: oldDir.dirty,
    flat: false,
    mtime: oldDir.mtime,
    mode: oldDir.mode
  }, options);
  for (const { key, child } of oldDir.eachChildSeries()) {
    await newDir.put(key, child);
  }
  return newDir;
}

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/utils/to-path-components.js
var toPathComponents = (path = "") => {
  return path.split(/(?<!\\)\//).filter(Boolean);
};

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/tree-builder.js
async function addToTree(elem, tree, options) {
  const pathElems = toPathComponents(elem.path ?? "");
  const lastIndex = pathElems.length - 1;
  let parent = tree;
  let currentPath = "";
  for (let i = 0; i < pathElems.length; i++) {
    const pathElem = pathElems[i];
    currentPath += `${currentPath !== "" ? "/" : ""}${pathElem}`;
    const last = i === lastIndex;
    parent.dirty = true;
    parent.cid = void 0;
    parent.size = void 0;
    if (last) {
      await parent.put(pathElem, elem);
      tree = await flatToShard(null, parent, options.shardSplitThresholdBytes, options);
    } else {
      let dir = await parent.get(pathElem);
      if (dir == null || !(dir instanceof Dir)) {
        dir = new DirFlat({
          root: false,
          dir: true,
          parent,
          parentKey: pathElem,
          path: currentPath,
          dirty: true,
          flat: true,
          mtime: dir?.unixfs?.mtime,
          mode: dir?.unixfs?.mode
        }, options);
      }
      await parent.put(pathElem, dir);
      parent = dir;
    }
  }
  return tree;
}
async function* flushAndYield(tree, blockstore) {
  if (!(tree instanceof Dir)) {
    if (tree.unixfs?.isDirectory() === true) {
      yield tree;
    }
    return;
  }
  yield* tree.flush(blockstore);
}
function defaultTreeBuilder(options) {
  return async function* treeBuilder(source, block) {
    let tree = new DirFlat({
      root: true,
      dir: true,
      path: "",
      dirty: true,
      flat: true
    }, options);
    let rootDir;
    let singleRoot = false;
    for await (const entry of source) {
      if (entry == null) {
        continue;
      }
      const dir = `${entry.originalPath ?? ""}`.split("/")[0];
      if (dir != null && dir !== "") {
        if (rootDir == null) {
          rootDir = dir;
          singleRoot = true;
        } else if (rootDir !== dir) {
          singleRoot = false;
        }
      }
      tree = await addToTree(entry, tree, options);
      if (entry.unixfs?.isDirectory() !== true) {
        yield entry;
      }
    }
    if (options.wrapWithDirectory || singleRoot && tree.childCount() > 1) {
      yield* flushAndYield(tree, block);
    } else {
      for (const unwrapped of tree.eachChildSeries()) {
        if (unwrapped == null) {
          continue;
        }
        yield* flushAndYield(unwrapped.child, block);
      }
    }
  };
}

// node_modules/.pnpm/ipfs-unixfs-importer@15.4.0/node_modules/ipfs-unixfs-importer/dist/src/index.js
async function* importer(source, blockstore, options = {}) {
  let candidates;
  if (Symbol.asyncIterator in source || Symbol.iterator in source) {
    candidates = source;
  } else {
    candidates = [source];
  }
  const wrapWithDirectory = options.wrapWithDirectory ?? false;
  const shardSplitThresholdBytes = options.shardSplitThresholdBytes ?? 262144;
  const shardFanoutBits = options.shardFanoutBits ?? 8;
  const cidVersion = options.cidVersion ?? 1;
  const rawLeaves = options.rawLeaves ?? true;
  const leafType = options.leafType ?? "file";
  const fileImportConcurrency = options.fileImportConcurrency ?? 50;
  const blockWriteConcurrency = options.blockWriteConcurrency ?? 10;
  const reduceSingleLeafToSelf = options.reduceSingleLeafToSelf ?? true;
  const chunker = options.chunker ?? fixedSize();
  const chunkValidator = options.chunkValidator ?? defaultChunkValidator();
  const buildDag = options.dagBuilder ?? defaultDagBuilder({
    chunker,
    chunkValidator,
    wrapWithDirectory,
    layout: options.layout ?? balanced(),
    bufferImporter: options.bufferImporter ?? defaultBufferImporter({
      cidVersion,
      rawLeaves,
      leafType,
      onProgress: options.onProgress
    }),
    blockWriteConcurrency,
    reduceSingleLeafToSelf,
    cidVersion,
    onProgress: options.onProgress,
    dirBuilder: options.dirBuilder,
    fileBuilder: options.fileBuilder
  });
  const buildTree = options.treeBuilder ?? defaultTreeBuilder({
    wrapWithDirectory,
    shardSplitThresholdBytes,
    shardFanoutBits,
    cidVersion,
    onProgress: options.onProgress
  });
  for await (const entry of buildTree(parallelBatch(buildDag(candidates, blockstore), fileImportConcurrency), blockstore)) {
    yield {
      cid: entry.cid,
      path: entry.path,
      unixfs: entry.unixfs,
      size: entry.size
    };
  }
}

// src/cid.mjs
var IPAB_UNIXFS_BASE_OPTIONS = {
  cidVersion: 1,
  rawLeaves: true,
  reduceSingleLeafToSelf: false,
  shardSplitThresholdBytes: 262144,
  shardSplitStrategy: "block-bytes",
  shardFanoutBits: 8,
  fileImportConcurrency: 1,
  blockWriteConcurrency: 1,
  chunker: fixedSize({ chunkSize: 262144 }),
  layout: balanced({ maxChildrenPerNode: 174 })
};
function createMemoryBlockstore() {
  const blocks = /* @__PURE__ */ new Map();
  return {
    async put(cid, value) {
      const chunks = [];
      let total = 0;
      const iterable = value instanceof Uint8Array ? [value] : value;
      for await (const part of iterable) {
        chunks.push(part);
        total += part.length;
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const part of chunks) {
        bytes.set(part, offset);
        offset += part.length;
      }
      blocks.set(cid.toV1().toString(), bytes);
      return cid;
    },
    async get(cid) {
      const bytes = blocks.get(cid.toV1().toString());
      if (!bytes) {
        throw new Error(`Missing block ${cid.toString()}`);
      }
      return bytes;
    }
  };
}
async function computeBytesCid(bytes) {
  const blockstore = createMemoryBlockstore();
  let root;
  for await (const entry of importer([{ content: bytes }], blockstore, {
    ...IPAB_UNIXFS_BASE_OPTIONS,
    wrapWithDirectory: false
  })) {
    root = entry.cid;
  }
  if (!root) {
    throw new Error("Failed to compute UnixFS CID for content.");
  }
  return root.toV1().toString();
}
async function computeFileCid(filePath) {
  const bytes = await readFile(filePath);
  return computeBytesCid(bytes);
}
async function collectDirectoryEntries(rootDir, relDir, out) {
  const fullDir = relDir ? join(rootDir, relDir) : rootDir;
  const entries = await readdir(fullDir, { withFileTypes: true });
  entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === ".DS_Store") continue;
    const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
    const fullPath = join(fullDir, entry.name);
    if (entry.isDirectory()) {
      out.push({ path: relPath });
      await collectDirectoryEntries(rootDir, relPath, out);
    } else if (entry.isFile()) {
      out.push({
        path: relPath,
        content: (async function* () {
          yield await readFile(fullPath);
        })()
      });
    }
  }
}
async function computeDirectoryCid(dirPath) {
  const candidates = [];
  await collectDirectoryEntries(dirPath, "", candidates);
  if (candidates.length === 0) {
    throw new Error(
      `Cannot compute UnixFS CID for empty directory: ${dirPath}`
    );
  }
  candidates.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const blockstore = createMemoryBlockstore();
  let root;
  for await (const entry of importer(candidates, blockstore, {
    ...IPAB_UNIXFS_BASE_OPTIONS,
    wrapWithDirectory: true
  })) {
    root = entry.cid;
  }
  if (!root) {
    throw new Error(`Failed to compute UnixFS CID for directory: ${dirPath}`);
  }
  return root.toV1().toString();
}

// src/config.mjs
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join as join2, resolve } from "node:path";
var SUBAGENT_ROLES = ["pm", "arch", "dev", "qa"];
var ALL_ROLES = ["pmo", "user", ...SUBAGENT_ROLES];
var ROLE_PROFILES = {
  pm: {
    title: "Product Manager",
    profile: "Large context window, balanced reasoning and clear language expression for requirements discovery, test-plan review, and acceptance guidance."
  },
  arch: {
    title: "Architect",
    profile: "Flagship reasoning model for technical research, architecture design, and rigorous code/design reviews."
  },
  dev: {
    title: "Developer",
    profile: "Strong, cost-effective coding model for engineering implementation and automated test development."
  },
  qa: {
    title: "QA Engineer",
    profile: "Cost-effective multimodal model skilled in computer use and manual acceptance/deployment verification."
  }
};
function getPmoHome() {
  return resolve(process.env.PMO_HOME || join2(homedir(), ".pmo"));
}
function getUserConfigPath() {
  return join2(getPmoHome(), "config.json");
}
function readUserConfig() {
  const configPath = getUserConfigPath();
  if (!existsSync(configPath)) {
    return { models: {}, adapters: {}, configPath, exists: false };
  }
  const raw = readFileSync(configPath, "utf8").replace(/^\uFEFF/, "");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in PMO config (${configPath}): ${err.message}`,
      { cause: err }
    );
  }
  return {
    models: parsed.models && typeof parsed.models === "object" ? parsed.models : {},
    adapters: parsed.adapters && typeof parsed.adapters === "object" ? parsed.adapters : {},
    configPath,
    exists: true
  };
}
var BUILTIN_ADAPTER_NAMES = ["copilot", "codex", "claude"];
function resolveAdapter(rawAdapter, { skillRoot }) {
  const requested = String(rawAdapter || "").trim();
  const userConfig = readUserConfig();
  if (!requested) {
    throw new Error(
      `Missing --adapter <name-or-command>. Pass a builtin (${BUILTIN_ADAPTER_NAMES.join(", ")}), an alias from ${userConfig.configPath} ("adapters"), or a shell command.`
    );
  }
  if (typeof userConfig.adapters[requested] === "string" && userConfig.adapters[requested].trim()) {
    return {
      requested,
      command: userConfig.adapters[requested].trim(),
      source: "user-config",
      configPath: userConfig.configPath
    };
  }
  if (BUILTIN_ADAPTER_NAMES.includes(requested)) {
    const execScript = join2(skillRoot, "bin", "adapter-exec.mjs");
    return {
      requested,
      command: `"${process.execPath}" "${execScript}" ${requested}`,
      source: "builtin",
      configPath: userConfig.configPath
    };
  }
  return {
    requested,
    command: requested,
    source: "shell",
    configPath: userConfig.configPath
  };
}
function getDefaultProjectsDir() {
  return join2(getPmoHome(), "projects");
}
function slugifyProjectName(input) {
  const cleaned = String(input || "").trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-+|-+$/g, "");
  if (!cleaned) {
    throw new Error("Project slug cannot be empty.");
  }
  return cleaned;
}
function resolveLedgerDir(ledgerOption, projectSlug) {
  if (ledgerOption) {
    return resolve(ledgerOption);
  }
  if (projectSlug) {
    return join2(getDefaultProjectsDir(), slugifyProjectName(projectSlug));
  }
  throw new Error(
    "Missing project ledger path. Provide --ledger <path> or --project <slug>."
  );
}
function resolveEffectiveRoleModels(projectModelMap = {}) {
  const userConfig = readUserConfig();
  const result = {};
  for (const role of SUBAGENT_ROLES) {
    if (projectModelMap[role]) {
      result[role] = {
        model: projectModelMap[role].model,
        source: "project-event",
        reason: projectModelMap[role].reason || null,
        profile: ROLE_PROFILES[role].profile
      };
    } else if (userConfig.models[role]) {
      result[role] = {
        model: userConfig.models[role],
        source: "user-config",
        reason: "Configured in user-level config.json",
        profile: ROLE_PROFILES[role].profile
      };
    } else {
      result[role] = {
        model: null,
        source: "unset",
        reason: "No project event or user config found; PMO should infer from available provider models and record via set-role-model.",
        profile: ROLE_PROFILES[role].profile
      };
    }
  }
  return result;
}

// src/events.mjs
import {
  appendFileSync,
  existsSync as existsSync2,
  mkdirSync,
  readdirSync,
  readFileSync as readFileSync2,
  renameSync,
  writeFileSync
} from "node:fs";
import { join as join3 } from "node:path";

// src/tower.mjs
var STAGES = [
  {
    id: "requirements",
    label: "\u9700\u6C42\u5B9A\u4E49",
    deliverable: "01-requirements",
    proposer: "pm",
    defaultApprovers: ["user"],
    bugApprovers: [],
    bugSkipped: false
  },
  {
    id: "tech-design",
    label: "\u6280\u672F\u65B9\u6848",
    deliverable: "02-tech-design",
    proposer: "arch",
    defaultApprovers: [],
    bugApprovers: [],
    bugSkipped: true
  },
  {
    id: "test-plan",
    label: "\u6D4B\u8BD5\u8BA1\u5212",
    deliverable: "03-test-plan",
    proposer: "qa",
    defaultApprovers: ["pm"],
    bugApprovers: [],
    bugSkipped: true
  },
  {
    id: "implementation",
    label: "\u4EA7\u54C1\u5B9E\u73B0",
    deliverable: "04-implementation",
    proposer: "dev",
    defaultApprovers: ["arch"],
    bugApprovers: ["arch"],
    bugSkipped: false
  },
  {
    id: "deployment",
    label: "\u90E8\u7F72\u9A8C\u8BC1",
    deliverable: "05-deployment",
    proposer: "dev",
    defaultApprovers: ["qa"],
    bugApprovers: ["qa"],
    bugSkipped: false
  },
  {
    id: "acceptance",
    label: "\u4EA4\u4ED8\u9A8C\u6536",
    deliverable: "06-acceptance",
    proposer: "pm",
    defaultApprovers: ["user"],
    bugApprovers: ["user"],
    bugSkipped: false
  }
];
var STAGE_MAP = new Map(STAGES.map((s) => [s.id, s]));
var VALID_KINDS = ["feature", "task", "bug"];
var APPROVER_ROLES = ["user", "pm", "arch", "dev", "qa"];
var SNAPSHOT_SCHEMA_VERSION = 1;
function formatWorkItemId(num) {
  if (!Number.isInteger(num) || num < 1) {
    throw new Error(`Work item ID must be a positive integer: ${num}`);
  }
  return String(num);
}
function normalizeWorkItemId(raw) {
  const text = String(raw ?? "").trim();
  if (!/^[1-9]\d*$/.test(text)) {
    throw new Error(
      `Invalid work item ID "${raw}". Expected a positive integer (e.g. 1, 2, 10).`
    );
  }
  return formatWorkItemId(Number.parseInt(text, 10));
}
function compareWorkItemIds(a, b) {
  return Number.parseInt(a, 10) - Number.parseInt(b, 10);
}
function assertValidStage(stageId) {
  const def = STAGE_MAP.get(stageId);
  if (!def) {
    throw new Error(
      `Unknown stage "${stageId}". Valid stages: ${STAGES.map((s) => s.id).join(", ")}`
    );
  }
  return def;
}
function assertValidApprovers(approvers) {
  if (!Array.isArray(approvers)) {
    throw new Error("Approvers must be an array of role IDs.");
  }
  const unique = [];
  for (const role of approvers) {
    const normalized = String(role).trim().toLowerCase();
    if (!normalized) continue;
    if (!APPROVER_ROLES.includes(normalized)) {
      throw new Error(
        `Invalid approver role "${role}". Allowed approver roles: ${APPROVER_ROLES.join(", ")}`
      );
    }
    if (!unique.includes(normalized)) {
      unique.push(normalized);
    }
  }
  return unique;
}
function defaultTowerConfig(kind = "feature") {
  const isBug = kind === "bug";
  const skipped = /* @__PURE__ */ new Set();
  const approvers = {};
  for (const stage of STAGES) {
    if (isBug && stage.bugSkipped) {
      skipped.add(stage.id);
    }
    approvers[stage.id] = isBug ? [...stage.bugApprovers] : [...stage.defaultApprovers];
  }
  return { skippedStages: [...skipped], stageApprovers: approvers };
}
function createEmptyRawState() {
  return {
    project: {
      slug: null,
      goal: null,
      initializedAt: null
    },
    roleModels: {},
    wiki: {},
    runner: { paused: false, reason: null, updatedAt: null, seq: 0 },
    directives: [],
    directiveMap: /* @__PURE__ */ new Map(),
    rawItems: /* @__PURE__ */ new Map(),
    maxWorkItemNum: 0,
    latestSeq: 0,
    eventCount: 0
  };
}
function serializeRawState(rawState) {
  const serializedItems = [];
  for (const item of rawState.rawItems.values()) {
    serializedItems.push({
      id: item.id,
      title: item.title,
      kind: item.kind,
      parentId: item.parentId,
      relatedTo: item.relatedTo,
      repo: item.repo,
      description: item.description,
      createdAt: item.createdAt,
      createdBy: item.createdBy,
      skippedStages: [...item.skippedSet].sort(),
      stageApprovers: item.stageApprovers,
      proposals: item.proposals,
      reviews: item.reviews,
      rejectionCounts: item.rejectionCounts,
      scheduleState: item.scheduleState,
      dependsOn: item.dependsOn
    });
  }
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    seq: rawState.latestSeq,
    eventCount: rawState.eventCount,
    project: rawState.project,
    roleModels: rawState.roleModels,
    wiki: rawState.wiki,
    runner: rawState.runner,
    directives: rawState.directives,
    maxWorkItemNum: rawState.maxWorkItemNum,
    rawItems: serializedItems
  };
}
function deserializeRawState(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || snapshot.schemaVersion !== SNAPSHOT_SCHEMA_VERSION || !Number.isInteger(snapshot.seq) || snapshot.seq < 0) {
    return null;
  }
  const cloned = structuredClone(snapshot);
  const rawState = createEmptyRawState();
  rawState.project = cloned.project || rawState.project;
  rawState.roleModels = cloned.roleModels || {};
  rawState.wiki = cloned.wiki || {};
  rawState.runner = cloned.runner || rawState.runner;
  rawState.directives = Array.isArray(cloned.directives) ? cloned.directives : [];
  for (const d of rawState.directives) {
    rawState.directiveMap.set(d.seq, d);
  }
  rawState.maxWorkItemNum = Number.isInteger(cloned.maxWorkItemNum) ? cloned.maxWorkItemNum : 0;
  rawState.latestSeq = cloned.seq;
  rawState.eventCount = Number.isInteger(cloned.eventCount) ? cloned.eventCount : cloned.seq;
  for (const item of Array.isArray(cloned.rawItems) ? cloned.rawItems : []) {
    rawState.rawItems.set(item.id, {
      ...item,
      repo: typeof item.repo === "string" && item.repo.trim() ? item.repo.trim() : null,
      children: [],
      skippedSet: new Set(
        Array.isArray(item.skippedStages) ? item.skippedStages : []
      )
    });
  }
  return rawState;
}
function applyEventsToRawState(rawState, events) {
  const { project, roleModels, wiki, runner, directives, directiveMap, rawItems } = rawState;
  for (const ev of events) {
    if (Number.isInteger(ev.seq) && ev.seq <= rawState.latestSeq) {
      continue;
    }
    if (Number.isInteger(ev.seq) && ev.seq > rawState.latestSeq) {
      rawState.latestSeq = ev.seq;
    }
    rawState.eventCount += 1;
    const p = ev.payload || {};
    switch (ev.type) {
      case "project.initialized": {
        project.slug = p.slug || project.slug;
        project.goal = p.goal || project.goal;
        project.initializedAt = ev.ts;
        break;
      }
      case "role.model.set": {
        if (SUBAGENT_ROLES.includes(p.role)) {
          roleModels[p.role] = {
            model: p.model,
            reason: p.reason || null,
            updatedAt: ev.ts,
            actor: ev.actor
          };
        }
        break;
      }
      case "wiki.updated": {
        wiki.latest = {
          cid: p.cid,
          summary: p.summary || null,
          updatedAt: ev.ts,
          actor: ev.actor
        };
        break;
      }
      case "work_item.created": {
        const id = normalizeWorkItemId(p.id);
        const num = Number.parseInt(id, 10);
        if (num > rawState.maxWorkItemNum) rawState.maxWorkItemNum = num;
        const kind = VALID_KINDS.includes(p.kind) ? p.kind : "feature";
        const defaults = defaultTowerConfig(kind);
        const skippedSet = new Set(
          Array.isArray(p.skippedStages) ? p.skippedStages : defaults.skippedStages
        );
        const stageApprovers = { ...defaults.stageApprovers };
        if (p.stageApprovers && typeof p.stageApprovers === "object") {
          for (const [stageId, list] of Object.entries(p.stageApprovers)) {
            if (STAGE_MAP.has(stageId)) {
              stageApprovers[stageId] = assertValidApprovers(list);
            }
          }
        }
        rawItems.set(id, {
          id,
          title: p.title,
          kind,
          parentId: p.parentId ? normalizeWorkItemId(p.parentId) : null,
          relatedTo: p.relatedTo ? normalizeWorkItemId(p.relatedTo) : null,
          repo: typeof p.repo === "string" && p.repo.trim() ? p.repo.trim() : null,
          description: p.description || "",
          createdAt: ev.ts,
          createdBy: ev.actor,
          children: [],
          skippedSet,
          stageApprovers,
          proposals: {},
          reviews: {},
          // stageId -> cid -> approverRole -> { decision, comment/reason, ts, actor }
          rejectionCounts: {},
          scheduleState: p.active === true ? "active" : "backlog",
          dependsOn: Array.isArray(p.dependsOn) ? [...new Set(p.dependsOn.map((d) => normalizeWorkItemId(d)))] : []
        });
        break;
      }
      case "work_item.activated": {
        const item = rawItems.get(normalizeWorkItemId(p.id));
        if (!item) break;
        item.scheduleState = "active";
        item.dependsOn = Array.isArray(p.dependsOn) ? [...new Set(p.dependsOn.map((d) => normalizeWorkItemId(d)))] : [];
        break;
      }
      case "work_item.deactivated": {
        const rootId = normalizeWorkItemId(p.id);
        if (!rawItems.has(rootId)) break;
        const toDeactivate = /* @__PURE__ */ new Set([rootId]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const [candidateId, candidate] of rawItems.entries()) {
            if (toDeactivate.has(candidateId)) continue;
            if (candidate.scheduleState === "active" && candidate.dependsOn.some((dep) => toDeactivate.has(dep))) {
              toDeactivate.add(candidateId);
              changed = true;
            }
          }
        }
        for (const tid of toDeactivate) {
          const t = rawItems.get(tid);
          t.scheduleState = "backlog";
          t.dependsOn = [];
        }
        break;
      }
      case "work_item.repo.set": {
        const item = rawItems.get(normalizeWorkItemId(p.id));
        if (!item) break;
        item.repo = typeof p.repo === "string" && p.repo.trim() ? p.repo.trim() : null;
        break;
      }
      case "work_item.tower.configured": {
        const item = rawItems.get(normalizeWorkItemId(p.id));
        if (!item) break;
        if (Array.isArray(p.skippedStages)) {
          item.skippedSet = new Set(
            p.skippedStages.filter((s) => STAGE_MAP.has(s))
          );
        }
        break;
      }
      case "work_item.stage.approvers.set": {
        const item = rawItems.get(normalizeWorkItemId(p.id));
        if (!item || !STAGE_MAP.has(p.stage)) break;
        item.stageApprovers[p.stage] = assertValidApprovers(p.approvers);
        break;
      }
      case "stage.proposed": {
        const item = rawItems.get(normalizeWorkItemId(p.id));
        if (!item || !STAGE_MAP.has(p.stage)) break;
        item.proposals[p.stage] = {
          cid: p.cid,
          baseCid: p.baseCid ?? null,
          dir: p.dir || STAGE_MAP.get(p.stage).deliverable,
          summary: p.summary || null,
          ts: ev.ts,
          actor: ev.actor
        };
        break;
      }
      case "stage.approved": {
        const item = rawItems.get(normalizeWorkItemId(p.id));
        if (!item || !STAGE_MAP.has(p.stage)) break;
        const stageReviews = item.reviews[p.stage] ||= {};
        const cidReviews = stageReviews[p.cid] ||= {};
        cidReviews[p.approver] = {
          decision: "approved",
          comment: p.comment || null,
          ts: ev.ts,
          actor: ev.actor
        };
        break;
      }
      case "stage.rejected": {
        const item = rawItems.get(normalizeWorkItemId(p.id));
        if (!item || !STAGE_MAP.has(p.stage)) break;
        const stageReviews = item.reviews[p.stage] ||= {};
        const cidReviews = stageReviews[p.cid] ||= {};
        cidReviews[p.approver] = {
          decision: "rejected",
          reason: p.reason || "",
          ts: ev.ts,
          actor: ev.actor
        };
        item.rejectionCounts[p.stage] = (item.rejectionCounts[p.stage] || 0) + 1;
        break;
      }
      case "directive.added": {
        const workItemId = p.workItemId ? normalizeWorkItemId(p.workItemId) : null;
        const dirId = String(p.id || `dir-${ev.seq}`);
        const entry = {
          seq: ev.seq,
          id: dirId,
          workItemId,
          role: String(p.role || "all").toLowerCase(),
          text: String(p.text || ""),
          ts: ev.ts,
          actor: ev.actor,
          ackedBy: {}
        };
        directives.push(entry);
        directiveMap.set(dirId, entry);
        break;
      }
      case "directive.acked": {
        const role = String(p.role || ev.actor || "").toLowerCase();
        const upToSeq = Number.isInteger(p.upToSeq) ? p.upToSeq : null;
        if (p.directiveId && directiveMap.has(p.directiveId)) {
          directiveMap.get(p.directiveId).ackedBy[role] = {
            seq: ev.seq,
            ts: ev.ts,
            actor: ev.actor
          };
        } else if (upToSeq !== null) {
          const wi = p.workItemId ? normalizeWorkItemId(p.workItemId) : null;
          for (const d of directives) {
            if (d.seq > upToSeq) continue;
            if (wi && d.workItemId && d.workItemId !== wi) continue;
            if (d.role !== "all" && d.role !== role) continue;
            d.ackedBy[role] = { seq: ev.seq, ts: ev.ts, actor: ev.actor };
          }
        }
        break;
      }
      case "runner.paused": {
        runner.paused = true;
        runner.reason = p.reason || null;
        runner.updatedAt = ev.ts;
        runner.seq = ev.seq;
        break;
      }
      case "runner.resumed": {
        runner.paused = false;
        runner.reason = p.reason || null;
        runner.updatedAt = ev.ts;
        runner.seq = ev.seq;
        break;
      }
      default:
        break;
    }
  }
  return rawState;
}
function finalizeState(rawState) {
  const { project, roleModels, wiki, runner, directives, rawItems } = rawState;
  for (const item of rawItems.values()) {
    item.children = [];
  }
  for (const item of rawItems.values()) {
    if (item.parentId && rawItems.has(item.parentId)) {
      rawItems.get(item.parentId).children.push(item.id);
    }
  }
  for (const item of rawItems.values()) {
    item.children.sort(compareWorkItemIds);
  }
  const computed = /* @__PURE__ */ new Map();
  const visiting = /* @__PURE__ */ new Set();
  function evaluateWorkItem(id) {
    if (computed.has(id)) return computed.get(id);
    if (visiting.has(id)) {
      throw new Error(
        `Cycle detected in work item parent-child tree involving ${id}.`
      );
    }
    visiting.add(id);
    const raw = rawItems.get(id);
    const evaluatedChildren = raw.children.map(
      (childId) => evaluateWorkItem(childId)
    );
    const incompleteChildren = evaluatedChildren.filter((c) => !c.complete).map((c) => c.id);
    const stages = [];
    let prevActive = null;
    for (const def of STAGES) {
      const skipped = raw.skippedSet.has(def.id);
      const approvers = [...raw.stageApprovers[def.id] || []];
      if (skipped) {
        stages.push({
          id: def.id,
          label: def.label,
          deliverable: def.deliverable,
          proposer: def.proposer,
          approvers,
          skipped: true,
          status: "skipped",
          currentCid: null,
          expectedBaseCid: prevActive ? prevActive.currentCid : null,
          proposal: null,
          reviews: {},
          pendingApprovers: [],
          rejections: [],
          blockedByChildren: []
        });
        continue;
      }
      const expectedBaseCid = prevActive ? prevActive.currentCid : null;
      const prereqApproved = !prevActive || prevActive.status === "approved";
      const proposal = raw.proposals[def.id] || null;
      let status;
      let currentCid = null;
      let activeReviews = {};
      let pendingApprovers = [];
      let rejections = [];
      let blockedByChildren = [];
      if (!proposal) {
        status = "pending";
      } else if (!prereqApproved || proposal.baseCid !== expectedBaseCid) {
        status = "invalidated";
      } else {
        currentCid = proposal.cid;
        const cidReviews = raw.reviews[def.id] && raw.reviews[def.id][proposal.cid] || {};
        for (const role of approvers) {
          if (cidReviews[role]) {
            activeReviews[role] = cidReviews[role];
          }
        }
        if (def.id === "acceptance" && incompleteChildren.length > 0) {
          status = "blocked";
          blockedByChildren = [...incompleteChildren];
          pendingApprovers = approvers.filter(
            (r) => !activeReviews[r] || activeReviews[r].decision !== "approved"
          );
        } else if (approvers.length === 0) {
          status = "approved";
        } else {
          rejections = approvers.filter(
            (r) => activeReviews[r] && activeReviews[r].decision === "rejected"
          ).map((r) => ({
            approver: r,
            reason: activeReviews[r].reason,
            ts: activeReviews[r].ts
          }));
          pendingApprovers = approvers.filter(
            (r) => !activeReviews[r] || activeReviews[r].decision !== "approved"
          );
          if (rejections.length > 0) {
            status = "rejected";
          } else if (pendingApprovers.length === 0) {
            status = "approved";
          } else {
            status = "proposed";
          }
        }
      }
      const stageState = {
        id: def.id,
        label: def.label,
        deliverable: def.deliverable,
        proposer: def.proposer,
        approvers,
        skipped: false,
        status,
        currentCid,
        expectedBaseCid,
        proposal,
        reviews: activeReviews,
        pendingApprovers,
        rejections,
        rejectionCount: raw.rejectionCounts[def.id] || 0,
        blockedByChildren
      };
      stages.push(stageState);
      prevActive = stageState;
    }
    const activeStages = stages.filter((s) => !s.skipped);
    const topActive = activeStages.length > 0 ? activeStages[activeStages.length - 1] : null;
    const complete = Boolean(
      topActive && topActive.status === "approved" && incompleteChildren.length === 0
    );
    const result = {
      id: raw.id,
      title: raw.title,
      kind: raw.kind,
      parentId: raw.parentId,
      repo: raw.repo,
      relatedTo: raw.relatedTo,
      description: raw.description,
      createdAt: raw.createdAt,
      createdBy: raw.createdBy,
      scheduleState: complete ? "active" : raw.scheduleState,
      dependsOn: [...raw.dependsOn],
      incompleteDeps: [],
      children: [...raw.children],
      incompleteChildren,
      complete,
      stages
    };
    visiting.delete(id);
    computed.set(id, result);
    return result;
  }
  for (const id of rawItems.keys()) {
    evaluateWorkItem(id);
  }
  for (const item of computed.values()) {
    item.incompleteDeps = item.dependsOn.filter((depId) => {
      const dep = computed.get(depId);
      return !dep || !dep.complete;
    });
  }
  return {
    project,
    roleModels,
    wiki,
    runner,
    directives,
    workItems: computed,
    nextWorkItemId: formatWorkItemId(rawState.maxWorkItemNum + 1),
    eventCount: rawState.eventCount,
    latestSeq: rawState.latestSeq
  };
}
function reduceEvents(events, baseSnapshot = null) {
  const rawState = (baseSnapshot ? deserializeRawState(baseSnapshot) : null) || createEmptyRawState();
  applyEventsToRawState(rawState, events);
  return finalizeState(rawState);
}
function getPendingDirectives(state, workItemId, role) {
  const wi = workItemId ? normalizeWorkItemId(workItemId) : null;
  const r = String(role || "").toLowerCase();
  return (state.directives || []).filter((d) => {
    if (wi && d.workItemId && d.workItemId !== wi) return false;
    if (d.role !== "all" && d.role !== r) return false;
    return !d.ackedBy[r];
  });
}
function getPreviousActiveStage(workItemState, stageId) {
  let prev = null;
  for (const st of workItemState.stages) {
    if (st.id === stageId) return prev;
    if (!st.skipped) prev = st;
  }
  return null;
}
function isValidRole(role) {
  return ALL_ROLES.includes(role);
}

// src/events.mjs
var EVENTS_DIRNAME = "events";
var SNAPSHOTS_DIRNAME = "snapshots";
var CURRENT_SEGMENT_FILENAME = "current.jsonl";
var LEGACY_EVENTS_FILENAME = "events.jsonl";
var DEFAULT_SEGMENT_SIZE = 500;
var SEALED_SEGMENT_RE = /^(\d+)-(\d+)\.jsonl$/;
var SNAPSHOT_FILE_RE = /^(\d+)\.json$/;
function padSeq(seq) {
  return String(seq).padStart(6, "0");
}
function getEventsDir(ledgerDir) {
  return join3(ledgerDir, EVENTS_DIRNAME);
}
function getCurrentSegmentPath(ledgerDir) {
  return join3(getEventsDir(ledgerDir), CURRENT_SEGMENT_FILENAME);
}
function getSnapshotsDir(ledgerDir) {
  return join3(ledgerDir, SNAPSHOTS_DIRNAME);
}
function getSnapshotPath(ledgerDir, seq) {
  return join3(getSnapshotsDir(ledgerDir), `${padSeq(seq)}.json`);
}
function isLedgerInitialized(ledgerDir) {
  return existsSync2(getEventsDir(ledgerDir));
}
function resolveSegmentSize(explicitSize) {
  if (Number.isInteger(explicitSize) && explicitSize > 0) {
    return explicitSize;
  }
  const envRaw = process.env.PMO_EVENT_SEGMENT_SIZE;
  if (envRaw) {
    const parsed = Number.parseInt(envRaw, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return DEFAULT_SEGMENT_SIZE;
}
function assertLedgerInitialized(ledgerDir) {
  const eventsDir = getEventsDir(ledgerDir);
  if (existsSync2(eventsDir)) return;
  const legacyPath = join3(ledgerDir, LEGACY_EVENTS_FILENAME);
  if (existsSync2(legacyPath)) {
    throw new Error(
      `Legacy single-file ledger detected (${legacyPath}). Migrate it first with: node <pmo-skill>/bin/migrate-ledger.mjs --ledger "${ledgerDir}"`
    );
  }
  throw new Error(`Project ledger not initialized (missing ${eventsDir}).`);
}
function parseJsonlFile(filePath) {
  if (!existsSync2(filePath)) return [];
  const raw = readFileSync2(filePath, "utf8");
  const events = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      events.push(JSON.parse(line));
    } catch (err) {
      throw new Error(
        `Invalid JSON on line ${i + 1} of ${filePath}: ${err.message}`,
        { cause: err }
      );
    }
  }
  return events;
}
function listSealedSegments(ledgerDir) {
  const eventsDir = getEventsDir(ledgerDir);
  if (!existsSync2(eventsDir)) return [];
  const entries = readdirSync(eventsDir);
  const segments = [];
  for (const file of entries) {
    const match = SEALED_SEGMENT_RE.exec(file);
    if (!match) continue;
    const startSeq = Number.parseInt(match[1], 10);
    const endSeq = Number.parseInt(match[2], 10);
    segments.push({
      file,
      path: join3(eventsDir, file),
      startSeq,
      endSeq
    });
  }
  segments.sort((a, b) => a.startSeq - b.startSeq || a.endSeq - b.endSeq);
  return segments;
}
function readEventsAfter(ledgerDir, afterSeq = 0) {
  assertLedgerInitialized(ledgerDir);
  const events = [];
  for (const seg of listSealedSegments(ledgerDir)) {
    if (seg.endSeq <= afterSeq) continue;
    for (const ev of parseJsonlFile(seg.path)) {
      if (ev.seq > afterSeq) events.push(ev);
    }
  }
  const currentPath = getCurrentSegmentPath(ledgerDir);
  if (existsSync2(currentPath)) {
    for (const ev of parseJsonlFile(currentPath)) {
      if (ev.seq > afterSeq) events.push(ev);
    }
  }
  return events;
}
function readEvents(ledgerDir) {
  return readEventsAfter(ledgerDir, 0);
}
function getLatestSeq(ledgerDir) {
  assertLedgerInitialized(ledgerDir);
  const currentPath = getCurrentSegmentPath(ledgerDir);
  if (existsSync2(currentPath)) {
    const currentEvents = parseJsonlFile(currentPath);
    if (currentEvents.length > 0) {
      return currentEvents[currentEvents.length - 1].seq;
    }
  }
  const sealed = listSealedSegments(ledgerDir);
  if (sealed.length > 0) {
    return sealed[sealed.length - 1].endSeq;
  }
  return 0;
}
function listSnapshots(ledgerDir) {
  const snapshotsDir = getSnapshotsDir(ledgerDir);
  if (!existsSync2(snapshotsDir)) return [];
  const entries = readdirSync(snapshotsDir);
  const snapshots = [];
  for (const file of entries) {
    const match = SNAPSHOT_FILE_RE.exec(file);
    if (!match) continue;
    const seq = Number.parseInt(match[1], 10);
    snapshots.push({
      file,
      path: join3(snapshotsDir, file),
      seq
    });
  }
  snapshots.sort((a, b) => a.seq - b.seq);
  return snapshots;
}
function readLatestSnapshot(ledgerDir, maxSeq = Infinity) {
  const candidates = listSnapshots(ledgerDir).filter((s) => s.seq <= maxSeq).reverse();
  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(readFileSync2(cand.path, "utf8"));
      if (parsed && parsed.schemaVersion === SNAPSHOT_SCHEMA_VERSION && parsed.seq === cand.seq) {
        return parsed;
      }
    } catch {
    }
  }
  return null;
}
function writeSnapshot(ledgerDir, rawState) {
  const snapshotsDir = getSnapshotsDir(ledgerDir);
  mkdirSync(snapshotsDir, { recursive: true });
  const serialized = serializeRawState(rawState);
  const targetPath = getSnapshotPath(ledgerDir, serialized.seq);
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, `${JSON.stringify(serialized, null, 2)}
`, "utf8");
  renameSync(tmpPath, targetPath);
  return targetPath;
}
function loadLedgerState(ledgerDir, { upToSeq } = {}) {
  assertLedgerInitialized(ledgerDir);
  const cap = upToSeq === void 0 ? Infinity : upToSeq;
  const snapshot = readLatestSnapshot(ledgerDir, cap);
  let deltaEvents = readEventsAfter(ledgerDir, snapshot ? snapshot.seq : 0);
  if (upToSeq !== void 0) {
    deltaEvents = deltaEvents.filter((e) => e.seq <= upToSeq);
  }
  return reduceEvents(deltaEvents, snapshot);
}
function sealCurrentSegment(ledgerDir, currentEvents) {
  const startSeq = currentEvents[0].seq;
  const endSeq = currentEvents[currentEvents.length - 1].seq;
  const eventsDir = getEventsDir(ledgerDir);
  const currentPath = getCurrentSegmentPath(ledgerDir);
  const sealedName = `${padSeq(startSeq)}-${padSeq(endSeq)}.jsonl`;
  const sealedPath = join3(eventsDir, sealedName);
  const prevSnap = readLatestSnapshot(ledgerDir, startSeq - 1);
  let rawState = (prevSnap ? deserializeRawState(prevSnap) : null) || createEmptyRawState();
  if (rawState.latestSeq === startSeq - 1) {
    applyEventsToRawState(rawState, currentEvents);
  } else {
    const missing = readEventsAfter(ledgerDir, rawState.latestSeq).filter(
      (e) => e.seq <= endSeq
    );
    applyEventsToRawState(rawState, missing);
  }
  renameSync(currentPath, sealedPath);
  writeFileSync(currentPath, "", "utf8");
  writeSnapshot(ledgerDir, rawState);
}
function appendEvent(ledgerDir, { type, actor, payload }, { segmentSize } = {}) {
  const eventsDir = getEventsDir(ledgerDir);
  mkdirSync(eventsDir, { recursive: true });
  const currentPath = getCurrentSegmentPath(ledgerDir);
  const currentEvents = existsSync2(currentPath) ? parseJsonlFile(currentPath) : [];
  let prevSeq = 0;
  if (currentEvents.length > 0) {
    prevSeq = currentEvents[currentEvents.length - 1].seq;
  } else {
    const sealed = listSealedSegments(ledgerDir);
    if (sealed.length > 0) {
      prevSeq = sealed[sealed.length - 1].endSeq;
    }
  }
  const event = {
    seq: prevSeq + 1,
    ts: (/* @__PURE__ */ new Date()).toISOString(),
    type,
    actor,
    payload: payload || {}
  };
  appendFileSync(currentPath, `${JSON.stringify(event)}
`, "utf8");
  const segSize = resolveSegmentSize(segmentSize);
  if (currentEvents.length + 1 >= segSize) {
    sealCurrentSegment(ledgerDir, [...currentEvents, event]);
  }
  return event;
}

// src/bundle.mjs
import {
  existsSync as existsSync3,
  mkdirSync as mkdirSync2,
  readFileSync as readFileSync3,
  readdirSync as readdirSync2,
  writeFileSync as writeFileSync2
} from "node:fs";
import { join as join4 } from "node:path";
function yamlQuote(value) {
  return JSON.stringify(String(value ?? ""));
}
function writeBundleManifest(dir, { title, description, entry, contentType = "text/markdown" }) {
  mkdirSync2(dir, { recursive: true });
  const bundleYaml = [
    `title: ${yamlQuote(title)}`,
    description ? `description: ${yamlQuote(description)}` : null,
    `entry: ${yamlQuote(entry)}`,
    `type: ".bundle-type.yaml"`,
    ""
  ].filter((line) => line !== null).join("\n");
  const bundleTypeYaml = `contentType: ${yamlQuote(contentType)}
`;
  writeFileSync2(join4(dir, ".bundle.yaml"), bundleYaml, "utf8");
  writeFileSync2(join4(dir, ".bundle-type.yaml"), bundleTypeYaml, "utf8");
}
function scaffoldProjectBundle(ledgerDir, { slug, goal }) {
  mkdirSync2(ledgerDir, { recursive: true });
  mkdirSync2(join4(ledgerDir, "events"), { recursive: true });
  mkdirSync2(join4(ledgerDir, "snapshots"), { recursive: true });
  mkdirSync2(join4(ledgerDir, "work-items"), { recursive: true });
  const wikiDir = join4(ledgerDir, "wiki");
  mkdirSync2(wikiDir, { recursive: true });
  const currentSegment = join4(ledgerDir, "events", "current.jsonl");
  if (!existsSync3(currentSegment)) {
    writeFileSync2(currentSegment, "", "utf8");
  }
  writeBundleManifest(ledgerDir, {
    title: `PMO Project: ${slug}`,
    description: goal,
    entry: "README.md"
  });
  const projectReadme = [
    `# Project: ${slug}`,
    "",
    `> ${goal}`,
    "",
    "## Ledger Layout",
    "",
    "- `events/` \u2014 Segmented append-only event log (`000001-000500.jsonl`, ..., `current.jsonl`).",
    "- `snapshots/` \u2014 Rebuildable raw-state checkpoints (`000500.json`, ...) aligned to sealed event segments.",
    "- `work-items/` \u2014 Individual work-item IPAB artifact bundles (`1/`, `2/`, ...).",
    "- `wiki/` \u2014 Shared project wiki IPAB artifact bundle.",
    ""
  ].join("\n");
  writeFileSync2(join4(ledgerDir, "README.md"), projectReadme, "utf8");
  writeBundleManifest(wikiDir, {
    title: `${slug} Wiki`,
    description: `Reference documentation and shared knowledge for project ${slug}.`,
    entry: "index.md"
  });
  const wikiIndex = [
    `# ${slug} Wiki`,
    "",
    `Project goal: ${goal}`,
    "",
    "Add shared architecture notes, domain glossaries, decisions, and references in this bundle.",
    ""
  ].join("\n");
  writeFileSync2(join4(wikiDir, "index.md"), wikiIndex, "utf8");
}
function scaffoldWorkItemBundle(ledgerDir, { id, title, kind, parentId, description }) {
  const wiDir = join4(ledgerDir, "work-items", id);
  mkdirSync2(wiDir, { recursive: true });
  writeBundleManifest(wiDir, {
    title: `${id}: ${title}`,
    description: description || `${kind} work item ${id}`,
    entry: "README.md"
  });
  const readmePath = join4(wiDir, "README.md");
  if (!existsSync3(readmePath)) {
    const lines = [
      `# ${id}: ${title}`,
      "",
      `- **Kind**: ${kind}`,
      `- **Parent**: ${parentId || "None"}`,
      "",
      description ? description : "See stage deliverables in this bundle.",
      ""
    ];
    writeFileSync2(readmePath, lines.join("\n"), "utf8");
  }
  return wiDir;
}
function scaffoldStageBundle(dir, { workItemId, stageId, stageLabel }) {
  mkdirSync2(dir, { recursive: true });
  writeBundleManifest(dir, {
    title: `Work Item ${workItemId} \u2014 ${stageLabel} (${stageId})`,
    description: `Stage deliverable bundle for work item ${workItemId} (${stageId}).`,
    entry: "index.md"
  });
  const indexPath = join4(dir, "index.md");
  if (!existsSync3(indexPath)) {
    writeFileSync2(
      indexPath,
      `# Work Item ${workItemId}: ${stageLabel} (${stageId})

`,
      "utf8"
    );
  }
}
function ensureValidStageBundle(dir, { workItemId, stageId, stageLabel }) {
  const entries = readdirSync2(dir);
  if (entries.length === 0) {
    throw new Error(`Stage draft directory is empty: ${dir}`);
  }
  const manifestPath = join4(dir, ".bundle.yaml");
  const typePath = join4(dir, ".bundle-type.yaml");
  if (!existsSync3(manifestPath)) {
    let entryFile = "index.md";
    if (!existsSync3(join4(dir, entryFile))) {
      const mdFiles = entries.filter((f) => f.endsWith(".md"));
      if (mdFiles.length === 1) {
        entryFile = mdFiles[0];
      } else {
        throw new Error(
          `Missing .bundle.yaml and index.md in ${dir}. Create index.md or provide a custom .bundle.yaml.`
        );
      }
    }
    writeBundleManifest(dir, {
      title: `Work Item ${workItemId} \u2014 ${stageLabel} (${stageId})`,
      description: `Stage deliverable bundle for work item ${workItemId} (${stageId}).`,
      entry: entryFile
    });
  } else {
    if (!existsSync3(typePath)) {
      writeFileSync2(typePath, 'contentType: "text/markdown"\n', "utf8");
    }
    const raw = readFileSync3(manifestPath, "utf8");
    const match = raw.match(/^\s*entry:\s*(.+?)\s*$/m);
    if (!match) {
      throw new Error(
        `Invalid .bundle.yaml in ${dir}: missing required "entry" field.`
      );
    }
    const entryVal = match[1].replace(/^["']|["']$/g, "");
    if (!existsSync3(join4(dir, entryVal))) {
      throw new Error(
        `Invalid .bundle.yaml in ${dir}: entry "${entryVal}" does not exist.`
      );
    }
  }
}

// src/context.mjs
import {
  closeSync,
  existsSync as existsSync4,
  mkdirSync as mkdirSync3,
  openSync,
  readFileSync as readFileSync4,
  renameSync as renameSync2,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync as writeFileSync3
} from "node:fs";
import { join as join5, resolve as resolve2 } from "node:path";
var ROLE_CONTEXT_TEMPLATES = {
  pm: (id) => `# Context \u2014 Work Item ${id} (pm)

## 1. Current Baseline
- Stage / Latest CID / Key inputs:

## 2. Decisions & Changes
- Record overrides as \`Previous -> New (Reason)\`:

## 3. User Preferences & Non-Goals
-

## 4. Open Questions for User
-

## 5. Acceptance Sensitivities
-
`,
  arch: (id) => `# Context \u2014 Work Item ${id} (arch)

## 1. Current Baseline
- Stage / Repo / Branch / Commit / Key inputs:

## 2. Decisions & Changes
- Record overrides as \`Previous -> New (Reason)\`:

## 3. Core Invariants & Contract Red Lines
-

## 4. Ruled-Out Approaches & Rationale
-

## 5. Review Watchlist & Residual Risks
-
`,
  dev: (id) => `# Context \u2014 Work Item ${id} (dev)

## 1. Current Baseline
- Stage / Worktree / Branch / Commit SHA:

## 2. Decisions & Changes
- Record overrides as \`Previous -> New (Reason)\`:

## 3. Worktree & Verification Commands
-

## 4. Codebase Pitfalls & Implementation Constraints
-

## 5. Active Rework / Review Findings
-
`,
  qa: (id) => `# Context \u2014 Work Item ${id} (qa)

## 1. Current Baseline
- Stage / Verified commit / Environment:

## 2. Decisions & Changes
- Record overrides as \`Previous -> New (Reason)\`:

## 3. Isolated Test Environment & Repro Setup
-

## 4. High-Risk Regressions & Failure Patterns
-

## 5. Explicit Uncovered Scope
-
`
};
function getContextFilePath(ledgerDir, workItemId, role) {
  return join5(ledgerDir, "work-items", workItemId, "context", `${role}.md`);
}
function sleepSync(ms) {
  const buf = new SharedArrayBuffer(4);
  const arr = new Int32Array(buf);
  Atomics.wait(arr, 0, 0, ms);
}
async function withFileLock(targetPath, fn) {
  const dir = resolve2(targetPath, "..");
  mkdirSync3(dir, { recursive: true });
  const lockPath = `${targetPath}.lock`;
  const deadline = Date.now() + 1e4;
  let fd = null;
  while (fd === null) {
    try {
      fd = openSync(lockPath, "wx");
      writeFileSync3(fd, `${process.pid} ${(/* @__PURE__ */ new Date()).toISOString()}
`, "utf8");
    } catch (err) {
      if (err && err.code === "EEXIST") {
        try {
          const st = statSync(lockPath);
          if (Date.now() - st.mtimeMs > 3e4) {
            unlinkSync(lockPath);
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() > deadline) {
          throw new Error(`Timed out acquiring context lock: ${lockPath}`, {
            cause: err
          });
        }
        sleepSync(20);
        continue;
      }
      throw err;
    }
  }
  try {
    return await fn();
  } finally {
    try {
      closeSync(fd);
    } catch {
    }
    try {
      unlinkSync(lockPath);
    } catch {
    }
  }
}
function splitLines(text) {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}
function computeUnifiedDiff(baseText, nextText, fromLabel, toLabel) {
  const a = splitLines(baseText);
  const b = splitLines(nextText);
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i2 = m - 1; i2 >= 0; i2 -= 1) {
    for (let j2 = n - 1; j2 >= 0; j2 -= 1) {
      if (a[i2] === b[j2]) {
        dp[i2][j2] = dp[i2 + 1][j2 + 1] + 1;
      } else {
        dp[i2][j2] = dp[i2 + 1][j2] >= dp[i2][j2 + 1] ? dp[i2 + 1][j2] : dp[i2][j2 + 1];
      }
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ type: " ", line: a[i], aLine: i + 1, bLine: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "-", line: a[i], aLine: i + 1, bLine: j + 1 });
      i += 1;
    } else {
      ops.push({ type: "+", line: b[j], aLine: i + 1, bLine: j + 1 });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ type: "-", line: a[i], aLine: i + 1, bLine: n + 1 });
    i += 1;
  }
  while (j < n) {
    ops.push({ type: "+", line: b[j], aLine: m + 1, bLine: j + 1 });
    j += 1;
  }
  const hasChanges = ops.some((op) => op.type !== " ");
  if (!hasChanges) {
    return "(no changes)";
  }
  const CONTEXT = 3;
  const hunks = [];
  let idx = 0;
  while (idx < ops.length) {
    if (ops[idx].type === " ") {
      idx += 1;
      continue;
    }
    const start = Math.max(0, idx - CONTEXT);
    let end = idx;
    while (end < ops.length) {
      if (ops[end].type !== " ") {
        end += 1;
        continue;
      }
      let nextChange = end;
      while (nextChange < ops.length && ops[nextChange].type === " ") {
        nextChange += 1;
      }
      if (nextChange < ops.length && nextChange - end <= CONTEXT * 2) {
        end = nextChange;
      } else {
        end = Math.min(ops.length, end + CONTEXT);
        break;
      }
    }
    hunks.push(ops.slice(start, end));
    idx = end;
  }
  const out = [`--- ${fromLabel}`, `+++ ${toLabel}`];
  for (const hunk of hunks) {
    const aStart = hunk[0].aLine;
    const bStart = hunk[0].bLine;
    const aCount = hunk.filter((op) => op.type !== "+").length;
    const bCount = hunk.filter((op) => op.type !== "-").length;
    out.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
    for (const op of hunk) {
      out.push(`${op.type}${op.line}`);
    }
  }
  return out.join("\n");
}
async function initContextInDraft({
  ledgerDir,
  draftDir,
  workItemId,
  role
}) {
  const ctxDir = join5(draftDir, "context");
  const metaPath = join5(ctxDir, "meta.json");
  const baseFile = join5(ctxDir, "base.md");
  const draftFile = join5(ctxDir, "draft.md");
  if (existsSync4(metaPath)) {
    const meta = JSON.parse(readFileSync4(metaPath, "utf8"));
    return {
      dir: ctxDir,
      metaPath,
      baseFile,
      draftFile,
      baseCid: meta.baseCid ?? null,
      existed: Boolean(meta.existed),
      reused: true
    };
  }
  mkdirSync3(ctxDir, { recursive: true });
  const publishedPath = getContextFilePath(ledgerDir, workItemId, role);
  let baseCid = null;
  let baseContent = "";
  let draftContent;
  let existed = false;
  if (existsSync4(publishedPath)) {
    baseContent = readFileSync4(publishedPath, "utf8");
    draftContent = baseContent;
    baseCid = await computeFileCid(publishedPath);
    existed = true;
  } else {
    const tmpl = ROLE_CONTEXT_TEMPLATES[role];
    draftContent = tmpl ? tmpl(workItemId) : `# Context \u2014 Work Item ${workItemId} (${role})

`;
  }
  writeFileSync3(baseFile, baseContent, "utf8");
  writeFileSync3(draftFile, draftContent, "utf8");
  writeFileSync3(
    metaPath,
    `${JSON.stringify(
      {
        workItemId,
        role,
        baseCid,
        existed,
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      },
      null,
      2
    )}
`,
    "utf8"
  );
  return {
    dir: ctxDir,
    metaPath,
    baseFile,
    draftFile,
    baseCid,
    existed,
    reused: false
  };
}
function atomicWriteFile(destPath, content) {
  mkdirSync3(resolve2(destPath, ".."), { recursive: true });
  const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  writeFileSync3(tmpPath, content, "utf8");
  try {
    renameSync2(tmpPath, destPath);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

// src/dual-loop.mjs
import { watch } from "node:fs";
import { dirname, join as join6, resolve as resolve3 } from "node:path";
import { fileURLToPath } from "node:url";
var __dirname = dirname(fileURLToPath(import.meta.url));
function resolveSkillRoot() {
  return resolve3(__dirname, "..");
}
function getLedger(flags) {
  return resolveLedgerDir(flags.ledger, flags.project);
}
function loadState(ledgerDir) {
  return { state: loadLedgerState(ledgerDir) };
}
function printOut(flags, jsonValue, humanFormatter) {
  if (flags.json) {
    console.log(JSON.stringify(jsonValue, null, 2));
  } else {
    console.log(humanFormatter(jsonValue));
  }
}
function computeNextAction(state, { ledgerDir, skillRoot = resolveSkillRoot(), maxRejections = 3 } = {}) {
  const latestSeq = state.latestSeq ?? state.eventCount ?? 0;
  if (state.runner?.paused) {
    return {
      kind: "paused",
      reason: state.runner.reason || "Paused by PMO",
      latestSeq,
      parallelizable: [],
      needUserItems: []
    };
  }
  const effectiveModels = resolveEffectiveRoleModels(state.roleModels);
  const allItems = [...state.workItems.values()].sort(
    (a, b) => compareWorkItemIds(a.id, b.id)
  );
  const incomplete = allItems.filter((wi) => !wi.complete);
  if (allItems.length === 0) {
    return {
      kind: "need-user",
      reason: "no-work-items",
      message: "No work items created yet. PMO should create a work item.",
      latestSeq,
      parallelizable: [],
      needUserItems: []
    };
  }
  if (incomplete.length === 0) {
    return {
      kind: "done",
      completedCount: allItems.length,
      latestSeq,
      parallelizable: [],
      needUserItems: []
    };
  }
  const activeIncomplete = incomplete.filter(
    (wi) => wi.scheduleState === "active"
  );
  if (activeIncomplete.length === 0) {
    return {
      kind: "need-user",
      reason: "no-active-work-items",
      message: "All remaining work items are in backlog. Call activate-work-item to schedule them.",
      backlogIds: incomplete.map((wi) => wi.id),
      latestSeq,
      parallelizable: [],
      needUserItems: []
    };
  }
  const readyByDeps = activeIncomplete.filter(
    (wi) => (wi.incompleteDeps || []).length === 0
  );
  const ordered = [
    ...readyByDeps.filter((wi) => wi.incompleteChildren.length === 0),
    ...readyByDeps.filter((wi) => wi.incompleteChildren.length > 0)
  ];
  const dispatches = [];
  const needUsers = [];
  const escalations = [];
  for (const wi of ordered) {
    const towerSummary = wi.stages.map((s) => ({
      stage: s.id,
      status: s.status,
      skipped: s.skipped,
      proposer: s.proposer,
      approvers: s.approvers
    }));
    const activeStages = wi.stages.filter((s) => !s.skipped);
    const nextStage = activeStages.find((s) => s.status !== "approved");
    if (!nextStage) continue;
    if (nextStage.status === "blocked") {
      continue;
    }
    if (nextStage.status === "rejected" && nextStage.rejectionCount >= maxRejections) {
      const latestRej = nextStage.rejections[nextStage.rejections.length - 1] || null;
      escalations.push({
        kind: "escalate",
        workItemId: wi.id,
        workItemTitle: wi.title,
        stage: nextStage.id,
        rejectionCount: nextStage.rejectionCount,
        latestReason: latestRej ? latestRej.reason : null,
        towerSummary,
        latestSeq
      });
      continue;
    }
    if (nextStage.status === "pending" || nextStage.status === "rejected" || nextStage.status === "invalidated") {
      const role = nextStage.proposer;
      const pendingDirectives = getPendingDirectives(state, wi.id, role);
      const latestRej = nextStage.rejections[nextStage.rejections.length - 1] || null;
      dispatches.push({
        kind: "dispatch",
        action: "propose",
        workItemId: wi.id,
        workItemTitle: wi.title,
        repo: wi.repo || null,
        stage: nextStage.id,
        deliverable: nextStage.deliverable,
        status: nextStage.status,
        role,
        model: effectiveModels[role]?.model || null,
        skillPath: join6(skillRoot, "skills", role, "SKILL.md"),
        cliPath: join6(skillRoot, "skills", role, "bin", `${role}.mjs`),
        contextPath: ledgerDir ? getContextFilePath(ledgerDir, wi.id, role) : null,
        pendingDirectives,
        rejectionReason: latestRej ? latestRej.reason : null,
        towerSummary,
        latestSeq
      });
      continue;
    }
    if (nextStage.status === "proposed") {
      const nonUserApprovers = nextStage.pendingApprovers.filter(
        (r) => r !== "user"
      );
      if (nonUserApprovers.length > 0) {
        const role = nonUserApprovers[0];
        const pendingDirectives = getPendingDirectives(state, wi.id, role);
        dispatches.push({
          kind: "dispatch",
          action: "review",
          workItemId: wi.id,
          workItemTitle: wi.title,
          repo: wi.repo || null,
          stage: nextStage.id,
          deliverable: nextStage.deliverable,
          cid: nextStage.currentCid,
          deliverablePath: ledgerDir ? join6(ledgerDir, "work-items", wi.id, nextStage.deliverable) : null,
          role,
          model: effectiveModels[role]?.model || null,
          skillPath: join6(skillRoot, "skills", role, "SKILL.md"),
          cliPath: join6(skillRoot, "skills", role, "bin", `${role}.mjs`),
          contextPath: ledgerDir ? getContextFilePath(ledgerDir, wi.id, role) : null,
          pendingDirectives,
          towerSummary,
          latestSeq
        });
      } else if (nextStage.pendingApprovers.includes("user")) {
        needUsers.push({
          kind: "need-user",
          reason: "stage-approval",
          workItemId: wi.id,
          workItemTitle: wi.title,
          stage: nextStage.id,
          cid: nextStage.currentCid,
          deliverablePath: ledgerDir ? join6(ledgerDir, "work-items", wi.id, nextStage.deliverable) : null,
          latestSeq
        });
      }
    }
  }
  if (escalations.length > 0) {
    return {
      ...escalations[0],
      parallelizable: dispatches,
      needUserItems: needUsers
    };
  }
  if (dispatches.length > 0) {
    return {
      ...dispatches[0],
      parallelizable: dispatches,
      needUserItems: needUsers
    };
  }
  if (needUsers.length > 0) {
    return {
      ...needUsers[0],
      parallelizable: [],
      needUserItems: needUsers
    };
  }
  return {
    kind: "need-user",
    reason: "stalled",
    message: "No dispatchable stages found; PMO inspection required.",
    latestSeq,
    parallelizable: [],
    needUserItems: []
  };
}
function enforceDirectivesPiggyback({
  ledgerDir,
  state,
  workItemId,
  role,
  flags
}) {
  if (!SUBAGENT_ROLES.includes(role)) {
    return { blocked: false, ackedUpTo: null, pendingDirectives: [] };
  }
  const pending = getPendingDirectives(state, workItemId, role);
  if (pending.length === 0) {
    return { blocked: false, ackedUpTo: null, pendingDirectives: [] };
  }
  const latestDirectiveSeq = pending[pending.length - 1].seq;
  const rawAck = flags["ack-directives"];
  let ackSeq = null;
  if (rawAck === true || rawAck === "all") {
    ackSeq = latestDirectiveSeq;
  } else if (rawAck !== void 0 && rawAck !== false) {
    const parsed = Number.parseInt(String(rawAck), 10);
    if (Number.isInteger(parsed)) ackSeq = parsed;
  }
  if (ackSeq === null || ackSeq < latestDirectiveSeq) {
    const payload = {
      status: "NEW_DIRECTIVES",
      workItemId,
      role,
      latestDirectiveSeq,
      pendingDirectives: pending.map((d) => ({
        seq: d.seq,
        id: d.id,
        text: d.text,
        ts: d.ts
      })),
      hint: `Review the human directive(s) above, adjust your work if needed, then re-run with --ack-directives ${latestDirectiveSeq}.`
    };
    printOut(flags, payload, (r) => {
      const lines = [
        `NEW_DIRECTIVES: ${r.pendingDirectives.length} unacknowledged directive(s) for work item ${r.workItemId} (${r.role}):`
      ];
      for (const d of r.pendingDirectives) {
        lines.push(`  - [seq=${d.seq} ${d.id}] ${d.text}`);
      }
      lines.push(`Next: ${r.hint}`);
      return lines.join("\n");
    });
    process.exitCode = 1;
    return { blocked: true, ackedUpTo: null, pendingDirectives: pending };
  }
  appendEvent(ledgerDir, {
    type: "directive.acked",
    actor: role,
    payload: {
      workItemId,
      role,
      upToSeq: ackSeq
    }
  });
  return { blocked: false, ackedUpTo: ackSeq, pendingDirectives: [] };
}
function assertNoDependencyCycle(state, targetId, nextDeps) {
  const visited = /* @__PURE__ */ new Set();
  const stack = [...nextDeps];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === targetId) {
      throw new Error(
        `Dependency cycle detected: activating work item ${targetId} with dependsOn=[${nextDeps.join(", ")}] creates a cycle.`
      );
    }
    if (visited.has(cur)) continue;
    visited.add(cur);
    const wi = state.workItems.get(cur);
    if (wi && Array.isArray(wi.dependsOn)) {
      for (const upstream of wi.dependsOn) stack.push(upstream);
    }
  }
}
function validateActivationDeps(state, targetId, rawDeps) {
  const deps = [
    ...new Set(
      (rawDeps || []).map((s) => String(s).trim()).filter(Boolean).map((s) => normalizeWorkItemId(s))
    )
  ];
  for (const depId of deps) {
    if (depId === targetId) {
      throw new Error(`Work item ${targetId} cannot depend on itself.`);
    }
    const dep = state.workItems.get(depId);
    if (!dep) {
      throw new Error(`Dependency work item "${depId}" does not exist.`);
    }
    if (!dep.complete && dep.scheduleState !== "active") {
      throw new Error(
        `Cannot activate work item ${targetId}: dependency "${depId}" is in backlog (activate "${depId}" first).`
      );
    }
  }
  assertNoDependencyCycle(state, targetId, deps);
  return deps;
}
async function actionActivateWorkItem({ flags, actor }) {
  const ledgerDir = getLedger(flags);
  const { state } = loadState(ledgerDir);
  const id = normalizeWorkItemId(flags["work-item"]);
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  if (wi.complete) {
    throw new Error(`Work item "${id}" is already complete.`);
  }
  const rawDeps = typeof flags["depends-on"] === "string" ? flags["depends-on"].split(",") : Array.isArray(flags["depends-on"]) ? flags["depends-on"].flatMap((v) => String(v).split(",")) : [];
  const dependsOn = validateActivationDeps(state, id, rawDeps);
  const event = appendEvent(ledgerDir, {
    type: "work_item.activated",
    actor,
    payload: { id, dependsOn }
  });
  const updated = loadState(ledgerDir).state.workItems.get(id);
  printOut(
    flags,
    {
      id,
      scheduleState: updated.scheduleState,
      dependsOn,
      event,
      workItem: updated
    },
    (r) => `Activated work item ${r.id}${r.dependsOn.length ? ` (dependsOn=[${r.dependsOn.join(", ")}])` : ""}`
  );
}
async function actionDeactivateWorkItem({ flags, actor }) {
  const ledgerDir = getLedger(flags);
  const { state } = loadState(ledgerDir);
  const id = normalizeWorkItemId(flags["work-item"]);
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  if (wi.complete) {
    throw new Error(`Cannot deactivate completed work item "${id}".`);
  }
  const reason = typeof flags.reason === "string" && flags.reason.trim() ? flags.reason.trim() : "";
  const cascaded = /* @__PURE__ */ new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [cid, item] of state.workItems.entries()) {
      if (cascaded.has(cid) || item.complete) continue;
      if (item.scheduleState === "active" && item.dependsOn.some((dep) => cascaded.has(dep))) {
        cascaded.add(cid);
        changed = true;
      }
    }
  }
  const cascadedIds = [...cascaded].filter((cid) => cid !== id).sort(compareWorkItemIds);
  const event = appendEvent(ledgerDir, {
    type: "work_item.deactivated",
    actor,
    payload: { id, reason }
  });
  printOut(
    flags,
    { id, scheduleState: "backlog", cascadedIds, reason, event },
    (r) => `Deactivated work item ${r.id} -> backlog${r.cascadedIds.length ? ` (cascaded to backlog: [${r.cascadedIds.join(", ")}])` : ""}`
  );
}
async function actionAddDirective({ flags, actor }) {
  const ledgerDir = getLedger(flags);
  const { state } = loadState(ledgerDir);
  const workItemId = typeof flags["work-item"] === "string" && flags["work-item"].trim() ? normalizeWorkItemId(flags["work-item"]) : null;
  if (workItemId && !state.workItems.has(workItemId)) {
    throw new Error(`Work item "${workItemId}" does not exist.`);
  }
  const role = String(flags.role || "all").trim().toLowerCase();
  if (role !== "all" && !SUBAGENT_ROLES.includes(role)) {
    throw new Error(
      `Invalid --role "${role}". Valid values: all, ${SUBAGENT_ROLES.join(", ")}`
    );
  }
  const text = typeof flags.text === "string" ? flags.text.trim() : "";
  if (!text) {
    throw new Error("Missing required option --text <directive text>.");
  }
  const event = appendEvent(ledgerDir, {
    type: "directive.added",
    actor,
    payload: {
      workItemId,
      role,
      text
    }
  });
  printOut(
    flags,
    {
      seq: event.seq,
      id: `dir-${event.seq}`,
      workItemId,
      role,
      text,
      event
    },
    (r) => `Added directive dir-${r.seq} (workItem=${r.workItemId || "all"}, role=${r.role}): ${r.text}`
  );
}
async function actionPauseRunner({ flags, actor }) {
  const ledgerDir = getLedger(flags);
  loadState(ledgerDir);
  const reason = typeof flags.reason === "string" && flags.reason.trim() ? flags.reason.trim() : "Paused by PMO";
  const event = appendEvent(ledgerDir, {
    type: "runner.paused",
    actor,
    payload: { reason }
  });
  printOut(
    flags,
    { paused: true, reason, event },
    (r) => `Runner paused (seq=${r.event.seq}): ${r.reason}`
  );
}
async function actionResumeRunner({ flags, actor }) {
  const ledgerDir = getLedger(flags);
  loadState(ledgerDir);
  const reason = typeof flags.reason === "string" && flags.reason.trim() ? flags.reason.trim() : "Resumed by PMO";
  const event = appendEvent(ledgerDir, {
    type: "runner.resumed",
    actor,
    payload: { reason }
  });
  printOut(
    flags,
    { paused: false, reason, event },
    (r) => `Runner resumed (seq=${r.event.seq}): ${r.reason}`
  );
}
async function actionNextAction({ flags }) {
  const ledgerDir = getLedger(flags);
  const { state } = loadState(ledgerDir);
  const maxRejections = flags["max-rejections"] ? Number.parseInt(String(flags["max-rejections"]), 10) : 3;
  const action = computeNextAction(state, {
    ledgerDir,
    maxRejections: Number.isInteger(maxRejections) && maxRejections > 0 ? maxRejections : 3
  });
  printOut(flags, action, (a) => {
    if (a.kind === "done") {
      return `NEXT_ACTION: DONE (${a.completedCount} work item(s) complete, seq=${a.latestSeq})`;
    }
    if (a.kind === "paused") {
      return `NEXT_ACTION: PAUSED (${a.reason}, seq=${a.latestSeq})`;
    }
    if (a.kind === "escalate") {
      return `NEXT_ACTION: ESCALATE wi=${a.workItemId} stage=${a.stage} rejections=${a.rejectionCount} (${a.latestReason || "no reason"})`;
    }
    if (a.kind === "need-user") {
      return `NEXT_ACTION: NEED_USER (${a.reason}) wi=${a.workItemId || "-"} stage=${a.stage || "-"} cid=${a.cid || "-"}`;
    }
    return [
      `NEXT_ACTION: DISPATCH (${a.action}) wi=${a.workItemId} stage=${a.stage} role=${a.role} model=${a.model || "auto"}`,
      `  skill:   ${a.skillPath}`,
      `  cli:     ${a.cliPath}`,
      `  context: ${a.contextPath}`,
      a.pendingDirectives.length > 0 ? `  directives: ${a.pendingDirectives.length} pending` : null
    ].filter(Boolean).join("\n");
  });
}
function parseFilterSet(raw) {
  if (!raw) {
    return /* @__PURE__ */ new Set([
      "need-user",
      "work-item-complete",
      "escalate",
      "paused",
      "stage.rejected"
    ]);
  }
  return new Set(
    String(raw).split(",").map((s) => s.trim()).filter(Boolean)
  );
}
function evaluateWaitMatch(ledgerDir, afterSeq, filters, maxRejections) {
  const latestSeq = getLatestSeq(ledgerDir);
  if (latestSeq <= afterSeq) return null;
  const newEvents = readEventsAfter(ledgerDir, afterSeq);
  if (newEvents.length === 0) return null;
  const state = loadLedgerState(ledgerDir);
  const next = computeNextAction(state, { ledgerDir, maxRejections });
  const reasons = [];
  if (filters.has("all")) {
    reasons.push("all");
  }
  for (const ev of newEvents) {
    if (filters.has(ev.type)) {
      reasons.push(`event:${ev.type}@${ev.seq}`);
    }
  }
  const prevState = loadLedgerState(ledgerDir, { upToSeq: afterSeq });
  const prevNext = computeNextAction(prevState, { ledgerDir, maxRejections });
  if (filters.has("need-user")) {
    const prevNeedKeys = new Set(
      (prevNext.needUserItems || []).map(
        (n) => `${n.workItemId}:${n.stage}:${n.cid || ""}`
      )
    );
    for (const item of next.needUserItems || []) {
      const key = `${item.workItemId}:${item.stage}:${item.cid || ""}`;
      if (!prevNeedKeys.has(key)) {
        reasons.push(`need-user:${item.workItemId}:${item.stage}`);
      }
    }
    if (reasons.length === 0 && next.kind === "need-user" && prevNext.kind !== "need-user") {
      reasons.push(`need-user:${next.workItemId || "-"}:${next.stage || "-"}`);
    }
  }
  if (filters.has("escalate") && next.kind === "escalate") {
    reasons.push(`escalate:${next.workItemId}:${next.stage}`);
  }
  if (filters.has("paused") && next.kind === "paused") {
    reasons.push("paused");
  }
  if (filters.has("done") && next.kind === "done") {
    reasons.push("done");
  }
  if (filters.has("work-item-complete")) {
    for (const [id, wi] of state.workItems.entries()) {
      const prevWi = prevState.workItems.get(id);
      if (wi.complete && (!prevWi || !prevWi.complete)) {
        reasons.push(`work-item-complete:${id}`);
      }
    }
  }
  if (reasons.length === 0) return null;
  return {
    matched: true,
    timedOut: false,
    afterSeq,
    latestSeq: state.latestSeq,
    reasons: [...new Set(reasons)],
    newEvents,
    nextAction: next
  };
}
async function actionWaitEvent({ flags }) {
  const ledgerDir = getLedger(flags);
  const { state: initialState } = loadState(ledgerDir);
  const afterSeq = flags["after-seq"] !== void 0 ? Number.parseInt(String(flags["after-seq"]), 10) : initialState.latestSeq;
  if (!Number.isInteger(afterSeq) || afterSeq < 0) {
    throw new Error("--after-seq must be a non-negative integer.");
  }
  const timeoutSec = flags.timeout !== void 0 ? Number(flags.timeout) : 300;
  const maxRejections = flags["max-rejections"] ? Number.parseInt(String(flags["max-rejections"]), 10) : 3;
  const filters = parseFilterSet(flags.filter);
  const eventsDir = getEventsDir(ledgerDir);
  const immediate = evaluateWaitMatch(
    ledgerDir,
    afterSeq,
    filters,
    maxRejections
  );
  if (immediate) {
    printOut(
      flags,
      immediate,
      (r) => `WAIT_EVENT MATCHED (seq=${r.latestSeq}): ${r.reasons.join(", ")} | next=${r.nextAction.kind}`
    );
    return;
  }
  const result = await new Promise((resolveWait) => {
    let settled = false;
    let watcher = null;
    let timer = null;
    let poller = null;
    function finish(payload) {
      if (settled) return;
      settled = true;
      if (watcher) {
        try {
          watcher.close();
        } catch {
        }
      }
      if (timer) clearTimeout(timer);
      if (poller) clearInterval(poller);
      resolveWait(payload);
    }
    function probe() {
      try {
        const hit = evaluateWaitMatch(
          ledgerDir,
          afterSeq,
          filters,
          maxRejections
        );
        if (hit) finish(hit);
      } catch {
      }
    }
    try {
      watcher = watch(eventsDir, () => probe());
    } catch {
    }
    poller = setInterval(probe, 500);
    if (Number.isFinite(timeoutSec) && timeoutSec > 0) {
      timer = setTimeout(() => {
        const { state: nowState } = loadState(ledgerDir);
        finish({
          matched: false,
          timedOut: true,
          afterSeq,
          latestSeq: nowState.latestSeq,
          reasons: [],
          newEvents: [],
          nextAction: computeNextAction(nowState, { ledgerDir, maxRejections })
        });
      }, timeoutSec * 1e3);
    }
  });
  printOut(
    flags,
    result,
    (r) => r.matched ? `WAIT_EVENT MATCHED (seq=${r.latestSeq}): ${r.reasons.join(", ")} | next=${r.nextAction.kind}` : `WAIT_EVENT TIMEOUT (seq=${r.latestSeq}, next=${r.nextAction.kind})`
  );
}

// src/cli-shared.mjs
import {
  cpSync,
  existsSync as existsSync5,
  mkdirSync as mkdirSync4,
  mkdtempSync,
  readdirSync as readdirSync3,
  readFileSync as readFileSync5,
  renameSync as renameSync3,
  rmSync as rmSync2,
  statSync as statSync2,
  writeFileSync as writeFileSync4
} from "node:fs";
import { join as join7, relative, resolve as resolve4 } from "node:path";
function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      let key;
      let val;
      if (eq !== -1) {
        key = token.slice(2, eq);
        val = token.slice(eq + 1);
      } else {
        key = token.slice(2);
        const next = argv[i + 1];
        if (next !== void 0 && !next.startsWith("--")) {
          val = next;
          i++;
        } else {
          val = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(flags, key)) {
        if (!Array.isArray(flags[key])) {
          flags[key] = [flags[key]];
        }
        flags[key].push(val);
      } else {
        flags[key] = val;
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}
function asArray(val) {
  if (val === void 0 || val === false) return [];
  if (Array.isArray(val))
    return val.flatMap((v) => String(v).split(",")).map((s) => s.trim()).filter(Boolean);
  if (val === true) return [];
  return String(val).split(",").map((s) => s.trim()).filter(Boolean);
}
function requireString(flags, key, label) {
  const v = flags[key];
  if (typeof v !== "string" || !v.trim()) {
    throw new Error(
      `Missing required option --${key}${label ? ` (${label})` : ""}.`
    );
  }
  return v.trim();
}
function getLedger2(flags) {
  return resolveLedgerDir(
    typeof flags.ledger === "string" ? flags.ledger : void 0,
    typeof flags.project === "string" ? flags.project : void 0
  );
}
function loadState2(ledgerDir) {
  return loadLedgerState(ledgerDir);
}
function formatJson(data) {
  return JSON.stringify(data, null, 2);
}
function printResult(flags, data, humanFormatter) {
  if (flags.json) {
    console.log(formatJson(data));
  } else {
    console.log(humanFormatter(data));
  }
}
function formatStageLine(st) {
  const approverStr = st.approvers.length > 0 ? st.approvers.join(",") : "none(auto)";
  const cidStr = st.currentCid ? ` cid=${st.currentCid.slice(0, 16)}...` : "";
  const extra = st.status === "blocked" ? ` [blocked by: ${st.blockedByChildren.join(", ")}]` : st.status === "rejected" ? ` [rejected: ${st.rejections.map((r) => `${r.approver}: ${r.reason}`).join("; ")}]` : st.status === "proposed" ? ` [awaiting: ${st.pendingApprovers.join(", ")}]` : "";
  return `  - ${st.id.padEnd(15)} ${st.status.padEnd(12)} proposer=${st.proposer.padEnd(4)} approvers=${approverStr}${cidStr}${extra}`;
}
function formatWorkItemHuman(wi) {
  const lines = [
    `${wi.id} [${wi.kind}] ${wi.title} (${wi.complete ? "COMPLETE" : "IN PROGRESS"})`,
    `  parent: ${wi.parentId || "none"}  children: ${wi.children.length ? wi.children.join(", ") : "none"}`
  ];
  if (wi.relatedTo) {
    lines.push(`  related: ${wi.relatedTo}`);
  }
  if (wi.repo) {
    lines.push(`  repo: ${wi.repo}`);
  }
  lines.push("  Consensus Tower (base -> tip):");
  for (const st of wi.stages) {
    lines.push(formatStageLine(st));
  }
  return lines.join("\n");
}
async function actionInitProject({ flags, actor }) {
  const goal = requireString(flags, "goal", "one-sentence project goal");
  const slug = slugifyProjectName(
    typeof flags.project === "string" && flags.project.trim() ? flags.project : typeof flags.name === "string" && flags.name.trim() ? flags.name : goal.slice(0, 40)
  );
  const ledgerDir = resolveLedgerDir(
    typeof flags.ledger === "string" ? flags.ledger : void 0,
    slug
  );
  if (isLedgerInitialized(ledgerDir) || existsSync5(join7(ledgerDir, "events.jsonl"))) {
    throw new Error(`Project ledger already initialized at ${ledgerDir}`);
  }
  scaffoldProjectBundle(ledgerDir, { slug, goal });
  const event = appendEvent(ledgerDir, {
    type: "project.initialized",
    actor,
    payload: { slug, goal }
  });
  const effectiveModels = resolveEffectiveRoleModels({});
  const result = { ledgerDir, slug, goal, event, roleModels: effectiveModels };
  printResult(flags, result, (r) => {
    const lines = [
      `Initialized PMO project "${r.slug}"`,
      `  Ledger: ${r.ledgerDir}`,
      `  Goal:   ${r.goal}`,
      "  Role models (record via set-role-model):"
    ];
    for (const role of SUBAGENT_ROLES) {
      const m = r.roleModels[role];
      lines.push(
        `    - ${role}: ${m.model || "(unset - infer from provider)"} [${m.source}]`
      );
    }
    return lines.join("\n");
  });
}
async function actionSetRoleModel({ flags, actor }) {
  const ledgerDir = getLedger2(flags);
  const role = requireString(
    flags,
    "role",
    SUBAGENT_ROLES.join("|")
  ).toLowerCase();
  if (!SUBAGENT_ROLES.includes(role)) {
    throw new Error(
      `Invalid role "${role}". Valid subagent roles: ${SUBAGENT_ROLES.join(", ")}`
    );
  }
  const model = requireString(flags, "model", "model identifier");
  const reason = typeof flags.reason === "string" ? flags.reason.trim() : "";
  loadState2(ledgerDir);
  const event = appendEvent(ledgerDir, {
    type: "role.model.set",
    actor,
    payload: { role, model, reason }
  });
  printResult(
    flags,
    { role, model, reason, event },
    (r) => `Set model for role "${r.role}" -> "${r.model}" (seq=${r.event.seq})`
  );
}
async function actionListRoleModels({ flags }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const effective = resolveEffectiveRoleModels(state.roleModels);
  printResult(flags, effective, (models) => {
    const lines = ["Effective role models:"];
    for (const role of SUBAGENT_ROLES) {
      const m = models[role];
      lines.push(
        `  - ${role.padEnd(5)} ${String(m.model || "(unset)").padEnd(24)} [${m.source}]`
      );
      lines.push(`          profile: ${m.profile}`);
    }
    return lines.join("\n");
  });
}
async function actionCreateWorkItem({ flags, actor, forcedKind }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const title = requireString(flags, "title", "work item title");
  const kind = forcedKind || (typeof flags.kind === "string" ? flags.kind.trim().toLowerCase() : "feature");
  if (!VALID_KINDS.includes(kind)) {
    throw new Error(
      `Invalid kind "${kind}". Valid kinds: ${VALID_KINDS.join(", ")}`
    );
  }
  const parentId = typeof flags.parent === "string" ? normalizeWorkItemId(flags.parent) : null;
  if (parentId && !state.workItems.has(parentId)) {
    throw new Error(`Parent work item "${parentId}" does not exist.`);
  }
  const relatedTo = typeof flags.related === "string" ? normalizeWorkItemId(flags.related) : null;
  if (relatedTo && !state.workItems.has(relatedTo)) {
    throw new Error(`Related work item "${relatedTo}" does not exist.`);
  }
  const description = typeof flags.description === "string" ? flags.description.trim() : "";
  const repo = typeof flags.repo === "string" && flags.repo.trim() ? resolve4(flags.repo.trim()) : null;
  const defaults = defaultTowerConfig(kind);
  let skippedStages = defaults.skippedStages;
  if (flags.skip !== void 0) {
    const requestedSkips = asArray(flags.skip);
    for (const s of requestedSkips) assertValidStage(s);
    skippedStages = [...new Set(requestedSkips)];
  }
  const id = state.nextWorkItemId;
  const active = flags.activate === true;
  const rawDeps = asArray(flags["depends-on"]);
  if (rawDeps.length > 0 && !active) {
    throw new Error(
      "--depends-on requires --activate (or set dependencies later via activate-work-item)."
    );
  }
  const dependsOn = active ? validateActivationDeps(state, id, rawDeps) : [];
  const wiDir = scaffoldWorkItemBundle(ledgerDir, {
    id,
    title,
    kind,
    parentId,
    description
  });
  const event = appendEvent(ledgerDir, {
    type: "work_item.created",
    actor,
    payload: {
      id,
      title,
      kind,
      parentId,
      relatedTo,
      repo,
      description,
      skippedStages,
      stageApprovers: defaults.stageApprovers,
      active,
      dependsOn
    }
  });
  const nextState = loadState2(ledgerDir);
  const wi = nextState.workItems.get(id);
  printResult(
    flags,
    { id, dir: wiDir, event, workItem: wi },
    (r) => `Created ${r.id} (${r.workItem.kind}) at ${r.dir}
${formatWorkItemHuman(r.workItem)}`
  );
}
async function actionSetWorkItemRepo({ flags, actor }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  if (!state.workItems.has(id)) {
    throw new Error(`Work item "${id}" does not exist.`);
  }
  const clear = flags.clear === true;
  const repo = clear ? null : resolve4(requireString(flags, "repo", "target git repository path"));
  const event = appendEvent(ledgerDir, {
    type: "work_item.repo.set",
    actor,
    payload: { id, repo }
  });
  const updated = loadState2(ledgerDir).workItems.get(id);
  printResult(
    flags,
    { id, repo, event, workItem: updated },
    (r) => r.repo ? `Set repo for work item ${r.id} -> ${r.repo} (seq=${r.event.seq})` : `Cleared repo for work item ${r.id} (seq=${r.event.seq})`
  );
}
async function actionConfigureTower({ flags, actor }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  const currentSkipped = new Set(
    wi.stages.filter((s) => s.skipped).map((s) => s.id)
  );
  const toSkip = asArray(flags.skip);
  const toEnable = asArray(flags.enable);
  if (toSkip.length === 0 && toEnable.length === 0) {
    throw new Error(
      "Provide at least one of --skip <stage,...> or --enable <stage,...>."
    );
  }
  for (const s of [...toSkip, ...toEnable]) assertValidStage(s);
  for (const s of toSkip) currentSkipped.add(s);
  for (const s of toEnable) currentSkipped.delete(s);
  if (currentSkipped.size === STAGES.length) {
    throw new Error("Cannot skip all 6 stages of a work item.");
  }
  const skippedStages = STAGES.filter((s) => currentSkipped.has(s.id)).map(
    (s) => s.id
  );
  const event = appendEvent(ledgerDir, {
    type: "work_item.tower.configured",
    actor,
    payload: { id, skippedStages }
  });
  const updated = loadState2(ledgerDir).workItems.get(id);
  printResult(
    flags,
    { id, skippedStages, event, workItem: updated },
    (r) => `Updated tower configuration for ${r.id}
${formatWorkItemHuman(r.workItem)}`
  );
}
async function actionSetStageApprovers({ flags, actor }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  const stageDef = assertValidStage(requireString(flags, "stage", "stage ID"));
  let approvers;
  if (flags.none === true || flags.approvers === "" || flags.approvers === "none") {
    approvers = [];
  } else if (flags.approvers !== void 0) {
    approvers = assertValidApprovers(asArray(flags.approvers));
  } else {
    throw new Error(
      "Provide --approvers <role1,role2> or --none for 0 approvers."
    );
  }
  const event = appendEvent(ledgerDir, {
    type: "work_item.stage.approvers.set",
    actor,
    payload: { id, stage: stageDef.id, approvers }
  });
  const updated = loadState2(ledgerDir).workItems.get(id);
  printResult(
    flags,
    { id, stage: stageDef.id, approvers, event, workItem: updated },
    (r) => `Set approvers for ${r.id}/${r.stage} -> [${r.approvers.join(", ") || "none"}]
${formatWorkItemHuman(r.workItem)}`
  );
}
async function actionEnableStage({ flags, actor }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  const toEnable = asArray(flags.stage);
  if (toEnable.length === 0) {
    throw new Error("Provide --stage <stage1,stage2> to enable.");
  }
  for (const s of toEnable) assertValidStage(s);
  const currentSkipped = new Set(
    wi.stages.filter((s) => s.skipped).map((s) => s.id)
  );
  for (const s of toEnable) currentSkipped.delete(s);
  const skippedStages = STAGES.filter((s) => currentSkipped.has(s.id)).map(
    (s) => s.id
  );
  const event = appendEvent(ledgerDir, {
    type: "work_item.tower.configured",
    actor,
    payload: { id, skippedStages }
  });
  const updated = loadState2(ledgerDir).workItems.get(id);
  printResult(
    flags,
    { id, enabled: toEnable, skippedStages, event, workItem: updated },
    (r) => `Enabled stage(s) [${r.enabled.join(", ")}] on work item ${r.id}
${formatWorkItemHuman(r.workItem)}`
  );
}
async function actionAddApprover({ flags, actor }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  const stageDef = assertValidStage(requireString(flags, "stage", "stage ID"));
  const rawAdd = asArray(flags.approver ?? flags.approvers);
  if (rawAdd.length === 0) {
    throw new Error(
      "Provide --approver <role> (or --approvers <r1,r2>) to add."
    );
  }
  const toAdd = assertValidApprovers(rawAdd);
  const stageState = wi.stages.find((s) => s.id === stageDef.id);
  const merged = assertValidApprovers([...stageState.approvers, ...toAdd]);
  const event = appendEvent(ledgerDir, {
    type: "work_item.stage.approvers.set",
    actor,
    payload: { id, stage: stageDef.id, approvers: merged }
  });
  const updated = loadState2(ledgerDir).workItems.get(id);
  printResult(
    flags,
    {
      id,
      stage: stageDef.id,
      added: toAdd,
      approvers: merged,
      event,
      workItem: updated
    },
    (r) => `Added approver(s) [${r.added.join(", ")}] to ${r.id}/${r.stage} -> [${r.approvers.join(", ")}]
${formatWorkItemHuman(r.workItem)}`
  );
}
function getManagedDraftsRoot() {
  return resolve4(getPmoHome(), "drafts");
}
function isInsideManagedDrafts(dirPath) {
  const rel = relative(getManagedDraftsRoot(), resolve4(dirPath));
  return Boolean(
    rel && !rel.startsWith("..") && !rel.startsWith("/") && !rel.startsWith("\\")
  );
}
function replaceDirectory(srcDir, destDir) {
  const parent = resolve4(destDir, "..");
  mkdirSync4(parent, { recursive: true });
  const stagingDir = `${destDir}.staging-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const backupDir = `${destDir}.backup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  cpSync(srcDir, stagingDir, { recursive: true });
  const hadDest = existsSync5(destDir);
  if (hadDest) {
    renameSync3(destDir, backupDir);
  }
  try {
    renameSync3(stagingDir, destDir);
  } catch (err) {
    if (hadDest && existsSync5(backupDir) && !existsSync5(destDir)) {
      renameSync3(backupDir, destDir);
    }
    rmSync2(stagingDir, { recursive: true, force: true });
    throw err;
  }
  if (hadDest) {
    rmSync2(backupDir, { recursive: true, force: true });
  }
}
async function actionPrepareDraft({ flags, actor, defaultStageId }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  const contextOnly = flags["context-only"] === true;
  const rawStage = contextOnly ? null : typeof flags.stage === "string" ? flags.stage.trim() : defaultStageId || null;
  let stageDef = null;
  if (rawStage) {
    stageDef = assertValidStage(rawStage);
    if (stageDef.proposer !== actor) {
      throw new Error(
        `Role "${actor}" cannot prepare a draft for stage "${stageDef.id}". Fixed proposer is "${stageDef.proposer}".`
      );
    }
    const stageState = wi.stages.find((s) => s.id === stageDef.id);
    if (stageState.skipped) {
      throw new Error(
        `Stage "${stageDef.id}" is skipped for work item ${id}. Enable it via configure-tower first.`
      );
    }
  }
  let draftDir;
  if (typeof flags["draft-dir"] === "string" && flags["draft-dir"].trim()) {
    draftDir = resolve4(flags["draft-dir"].trim());
    mkdirSync4(draftDir, { recursive: true });
  } else {
    const draftsRoot = getManagedDraftsRoot();
    mkdirSync4(draftsRoot, { recursive: true });
    const prefix = `${state.project.slug || "project"}-wi${id}-${actor}-`;
    draftDir = mkdtempSync(join7(draftsRoot, prefix));
  }
  const context = await initContextInDraft({
    ledgerDir,
    draftDir,
    workItemId: id,
    role: actor
  });
  let stageDir = null;
  let copiedFromPublished = false;
  if (stageDef) {
    stageDir = join7(draftDir, "stages", stageDef.deliverable);
    mkdirSync4(stageDir, { recursive: true });
    const publishedDir = join7(
      ledgerDir,
      "work-items",
      id,
      stageDef.deliverable
    );
    if (existsSync5(publishedDir)) {
      cpSync(publishedDir, stageDir, { recursive: true });
      copiedFromPublished = true;
    } else {
      scaffoldStageBundle(stageDir, {
        workItemId: id,
        stageId: stageDef.id,
        stageLabel: stageDef.label
      });
    }
  }
  const pendingDirectives = getPendingDirectives(state, id, actor).map((d) => ({
    seq: d.seq,
    id: d.id,
    text: d.text,
    ts: d.ts
  }));
  printResult(
    flags,
    {
      id,
      role: actor,
      draftDir,
      context,
      stage: stageDef ? stageDef.id : null,
      deliverable: stageDef ? stageDef.deliverable : null,
      stageDir,
      copiedFromPublished,
      pendingDirectives
    },
    (r) => {
      const lines = [
        `Prepared draft directory for work item ${r.id} (${r.role}):`,
        `  draftDir:  ${r.draftDir}`,
        `  context:   ${r.context.draftFile} (baseCid=${r.context.baseCid || "none"})`
      ];
      if (r.stageDir) {
        lines.push(
          `  stageDir:  ${r.stageDir} (${r.copiedFromPublished ? "copied from published" : "new scaffold"})`
        );
      }
      if (r.pendingDirectives.length > 0) {
        lines.push(`  pendingDirectives (${r.pendingDirectives.length}):`);
        for (const d of r.pendingDirectives) {
          lines.push(`    - [seq=${d.seq} ${d.id}] ${d.text}`);
        }
      }
      return lines.join("\n");
    }
  );
}
async function actionProposeStage({ flags, actor, stageId }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  const stageDef = assertValidStage(stageId);
  if (stageDef.proposer !== actor) {
    throw new Error(
      `Role "${actor}" cannot propose stage "${stageDef.id}". Fixed proposer is "${stageDef.proposer}".`
    );
  }
  const stageState = wi.stages.find((s) => s.id === stageDef.id);
  if (stageState.skipped) {
    throw new Error(
      `Stage "${stageDef.id}" is skipped for work item ${id}. Enable it via configure-tower first.`
    );
  }
  const prevActive = getPreviousActiveStage(wi, stageDef.id);
  if (prevActive && prevActive.status !== "approved") {
    throw new Error(
      `Cannot propose "${stageDef.id}" for work item ${id}: prerequisite stage "${prevActive.id}" is "${prevActive.status}" (must be "approved").`
    );
  }
  const guard = enforceDirectivesPiggyback({
    ledgerDir,
    state,
    workItemId: id,
    role: actor,
    flags
  });
  if (guard.blocked) return;
  const rawFrom = resolve4(
    requireString(
      flags,
      "from",
      "path to draft directory (from prepare-draft)"
    )
  );
  if (!existsSync5(rawFrom) || !statSync2(rawFrom).isDirectory()) {
    throw new Error(
      `Draft directory does not exist or is not a directory: ${rawFrom}`
    );
  }
  const nestedStageDir = join7(rawFrom, "stages", stageDef.deliverable);
  const isUnifiedDraft = existsSync5(nestedStageDir) && statSync2(nestedStageDir).isDirectory();
  const fromDir = isUnifiedDraft ? nestedStageDir : rawFrom;
  ensureValidStageBundle(fromDir, {
    workItemId: id,
    stageId: stageDef.id,
    stageLabel: stageDef.label
  });
  const cid = await computeDirectoryCid(fromDir);
  const baseCid = prevActive ? prevActive.currentCid : null;
  const summary = typeof flags.summary === "string" ? flags.summary.trim() : "";
  const publishedDir = join7(ledgerDir, "work-items", id, stageDef.deliverable);
  replaceDirectory(fromDir, publishedDir);
  const event = appendEvent(ledgerDir, {
    type: "stage.proposed",
    actor,
    payload: {
      id,
      stage: stageDef.id,
      cid,
      baseCid,
      dir: stageDef.deliverable,
      summary
    }
  });
  let draftCleaned = false;
  if (!flags["keep-draft"] && isInsideManagedDrafts(fromDir)) {
    rmSync2(fromDir, { recursive: true, force: true });
    draftCleaned = true;
  }
  const updated = loadState2(ledgerDir).workItems.get(id);
  const updatedStage = updated.stages.find((s) => s.id === stageDef.id);
  printResult(
    flags,
    {
      id,
      stage: stageDef.id,
      dir: stageDef.deliverable,
      cid,
      baseCid,
      status: updatedStage.status,
      draftCleaned,
      event,
      workItem: updated
    },
    (r) => `Proposed ${r.id}/${r.stage} (cid=${r.cid}, status=${r.status}${r.draftCleaned ? ", stage draft cleaned" : ""})
${formatWorkItemHuman(r.workItem)}`
  );
}
async function actionReadContext({ flags, actor }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  if (!state.workItems.has(id)) {
    throw new Error(`Work item "${id}" does not exist.`);
  }
  const filePath = getContextFilePath(ledgerDir, id, actor);
  const exists2 = existsSync5(filePath);
  const content = exists2 ? readFileSync5(filePath, "utf8") : "";
  const cid = exists2 ? await computeFileCid(filePath) : null;
  const pendingDirectives = getPendingDirectives(state, id, actor).map((d) => ({
    seq: d.seq,
    id: d.id,
    text: d.text,
    ts: d.ts
  }));
  printResult(
    flags,
    {
      id,
      role: actor,
      path: filePath,
      exists: exists2,
      cid,
      content,
      pendingDirectives
    },
    (r) => {
      const dirLines = r.pendingDirectives.length > 0 ? [
        "",
        `Pending directives (${r.pendingDirectives.length}):`,
        ...r.pendingDirectives.map(
          (d) => `  - [seq=${d.seq} ${d.id}] ${d.text}`
        )
      ].join("\n") : "";
      if (!r.exists) {
        return `Context note for ${r.id}/${r.role} does not exist yet (${r.path}).${dirLines}`;
      }
      return `# Context ${r.id}/${r.role} (cid=${r.cid})
# Path: ${r.path}

${r.content}${dirLines}`;
    }
  );
}
async function actionCommitContext({ flags, actor }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  if (!state.workItems.has(id)) {
    throw new Error(`Work item "${id}" does not exist.`);
  }
  const draftDir = resolve4(
    requireString(flags, "from", "path to draftDir (from prepare-draft)")
  );
  const ctxDir = join7(draftDir, "context");
  const metaPath = join7(ctxDir, "meta.json");
  const basePath = join7(ctxDir, "base.md");
  const oursPath = join7(ctxDir, "draft.md");
  if (!existsSync5(metaPath) || !existsSync5(oursPath)) {
    throw new Error(
      `Invalid context draft directory (missing context/meta.json or context/draft.md): ${draftDir}`
    );
  }
  const meta = JSON.parse(readFileSync5(metaPath, "utf8"));
  if (meta.workItemId !== id || meta.role !== actor) {
    throw new Error(
      `Context draft mismatch: draft belongs to work-item=${meta.workItemId}, role=${meta.role} (requested work-item=${id}, role=${actor}).`
    );
  }
  const rawExpected = flags["expected-cid"];
  const expectedCid = rawExpected !== void 0 ? rawExpected === "" || rawExpected === "none" || rawExpected === "null" ? null : String(rawExpected).trim() : meta.baseCid ?? null;
  const theirsPath = getContextFilePath(ledgerDir, id, actor);
  const baseText = existsSync5(basePath) ? readFileSync5(basePath, "utf8") : "";
  const oursText = readFileSync5(oursPath, "utf8");
  const outcome = await withFileLock(theirsPath, async () => {
    const theirsExists = existsSync5(theirsPath);
    const headCid = theirsExists ? await computeFileCid(theirsPath) : null;
    if (headCid !== expectedCid) {
      const theirsText = theirsExists ? readFileSync5(theirsPath, "utf8") : "";
      return {
        conflict: true,
        expectedCid,
        headCid,
        basePath,
        oursPath,
        theirsPath,
        theirsDiff: computeUnifiedDiff(baseText, theirsText, "base", "theirs"),
        oursDiff: computeUnifiedDiff(baseText, oursText, "base", "ours")
      };
    }
    atomicWriteFile(theirsPath, oursText);
    const newCid = await computeFileCid(theirsPath);
    return { conflict: false, previousCid: expectedCid, cid: newCid };
  });
  if (outcome.conflict) {
    const payload = {
      status: "CONFLICT",
      id,
      role: actor,
      expectedCid: outcome.expectedCid,
      headCid: outcome.headCid,
      basePath: outcome.basePath,
      oursPath: outcome.oursPath,
      theirsPath: outcome.theirsPath,
      theirsDiff: outcome.theirsDiff,
      oursDiff: outcome.oursDiff,
      hint: `Semantically 3-way merge into ${outcome.oursPath}, then retry: commit-context --work-item ${id} --from "${draftDir}" --expected-cid ${outcome.headCid || "none"}`
    };
    printResult(
      flags,
      payload,
      (r) => [
        `CONFLICT: context/${r.role}.md for work item ${r.id} changed concurrently.`,
        `  expectedCid: ${r.expectedCid || "none"}`,
        `  headCid:     ${r.headCid || "none"}`,
        `  basePath:    ${r.basePath}`,
        `  oursPath:    ${r.oursPath}`,
        `  theirsPath:  ${r.theirsPath}`,
        "",
        "=== theirs vs base ===",
        r.theirsDiff,
        "",
        "=== ours vs base ===",
        r.oursDiff,
        "",
        `Next: ${r.hint}`
      ].join("\n")
    );
    process.exitCode = 1;
    return;
  }
  let draftCleaned = false;
  if (flags["keep-draft"] !== true && isInsideManagedDrafts(draftDir)) {
    const stagesDir = join7(draftDir, "stages");
    const hasPendingStages = existsSync5(stagesDir) && readdirSync3(stagesDir).length > 0;
    if (hasPendingStages) {
      rmSync2(ctxDir, { recursive: true, force: true });
    } else {
      rmSync2(draftDir, { recursive: true, force: true });
      draftCleaned = true;
    }
  } else {
    writeFileSync4(basePath, oursText, "utf8");
    writeFileSync4(
      metaPath,
      `${JSON.stringify({ ...meta, baseCid: outcome.cid, existed: true }, null, 2)}
`,
      "utf8"
    );
  }
  printResult(
    flags,
    {
      status: "OK",
      id,
      role: actor,
      path: theirsPath,
      previousCid: outcome.previousCid,
      cid: outcome.cid,
      draftCleaned
    },
    (r) => `Committed context ${r.id}/${r.role} (cid=${r.cid}${r.draftCleaned ? ", draftDir cleaned" : ""})`
  );
}
async function actionCleanupDraft({ flags }) {
  const draftDir = resolve4(
    requireString(flags, "from", "path to draftDir (from prepare-draft)")
  );
  if (!isInsideManagedDrafts(draftDir)) {
    throw new Error(
      `Refusing to delete directory outside managed drafts root: ${draftDir}`
    );
  }
  const existed = existsSync5(draftDir);
  if (existed) {
    rmSync2(draftDir, { recursive: true, force: true });
  }
  printResult(
    flags,
    { draftDir, cleaned: existed },
    (r) => r.cleaned ? `Cleaned draft directory: ${r.draftDir}` : `Draft directory already absent: ${r.draftDir}`
  );
}
async function actionReviewStage({
  flags,
  actor,
  approverRole,
  decision
}) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  const stageDef = assertValidStage(requireString(flags, "stage", "stage ID"));
  const stageState = wi.stages.find((s) => s.id === stageDef.id);
  if (stageState.skipped) {
    throw new Error(`Stage "${stageDef.id}" is skipped for work item ${id}.`);
  }
  if (!stageState.approvers.includes(approverRole)) {
    throw new Error(
      `Role "${approverRole}" is not an assigned approver for ${id}/${stageDef.id}. Assigned approvers: [${stageState.approvers.join(", ") || "none"}].`
    );
  }
  if (stageState.status === "blocked") {
    throw new Error(
      `Stage "${stageDef.id}" for work item ${id} is blocked by incomplete children: ${stageState.blockedByChildren.join(", ")}.`
    );
  }
  const guard = enforceDirectivesPiggyback({
    ledgerDir,
    state,
    workItemId: id,
    role: actor,
    flags
  });
  if (guard.blocked) return;
  if (!stageState.currentCid || stageState.status === "pending" || stageState.status === "invalidated") {
    throw new Error(
      `Stage "${stageDef.id}" for work item ${id} has no valid current proposal to review (status=${stageState.status}).`
    );
  }
  if (typeof flags.cid === "string" && flags.cid.trim() && flags.cid.trim() !== stageState.currentCid) {
    throw new Error(
      `CID mismatch: provided ${flags.cid.trim()}, but current proposed CID is ${stageState.currentCid}.`
    );
  }
  const publishedDir = join7(ledgerDir, "work-items", id, stageDef.deliverable);
  if (!existsSync5(publishedDir) || !statSync2(publishedDir).isDirectory()) {
    throw new Error(
      `Published stage bundle directory missing on disk: ${publishedDir}`
    );
  }
  const diskCid = await computeDirectoryCid(publishedDir);
  if (diskCid !== stageState.currentCid) {
    throw new Error(
      `Published bundle on disk (${diskCid}) differs from proposed CID (${stageState.currentCid}). Proposer must re-propose before review.`
    );
  }
  let event;
  if (decision === "approved") {
    const comment = typeof flags.comment === "string" ? flags.comment.trim() : "";
    event = appendEvent(ledgerDir, {
      type: "stage.approved",
      actor,
      payload: {
        id,
        stage: stageDef.id,
        cid: stageState.currentCid,
        approver: approverRole,
        comment
      }
    });
  } else {
    const reason = requireString(flags, "reason", "rejection reason");
    event = appendEvent(ledgerDir, {
      type: "stage.rejected",
      actor,
      payload: {
        id,
        stage: stageDef.id,
        cid: stageState.currentCid,
        approver: approverRole,
        reason
      }
    });
  }
  const updated = loadState2(ledgerDir).workItems.get(id);
  const updatedStage = updated.stages.find((s) => s.id === stageDef.id);
  printResult(
    flags,
    {
      id,
      stage: stageDef.id,
      decision,
      approver: approverRole,
      cid: stageState.currentCid,
      status: updatedStage.status,
      event,
      workItem: updated
    },
    (r) => `${r.decision === "approved" ? "Approved" : "Rejected"} ${r.id}/${r.stage} as ${r.approver} (cid=${r.cid}, status=${r.status})
${formatWorkItemHuman(r.workItem)}`
  );
}
async function actionUpdateWiki({ flags, actor }) {
  const ledgerDir = getLedger2(flags);
  loadState2(ledgerDir);
  const wikiRoot = resolve4(ledgerDir, "wiki");
  if (!existsSync5(wikiRoot) || !statSync2(wikiRoot).isDirectory()) {
    throw new Error(`Wiki bundle directory does not exist: ${wikiRoot}`);
  }
  const cid = await computeDirectoryCid(wikiRoot);
  const summary = typeof flags.summary === "string" ? flags.summary.trim() : "";
  const event = appendEvent(ledgerDir, {
    type: "wiki.updated",
    actor,
    payload: { cid, summary }
  });
  printResult(
    flags,
    { wikiRoot, cid, summary, event },
    (r) => `Recorded wiki bundle update (cid=${r.cid}${r.summary ? `, summary="${r.summary}"` : ""})`
  );
}
async function actionShowWorkItem({ flags }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const id = normalizeWorkItemId(
    requireString(flags, "work-item", "work item ID")
  );
  const wi = state.workItems.get(id);
  if (!wi) throw new Error(`Work item "${id}" does not exist.`);
  const bundleCid = await computeDirectoryCid(
    join7(ledgerDir, "work-items", id)
  );
  printResult(
    flags,
    { ...wi, bundleCid },
    (r) => `${formatWorkItemHuman(r)}
  bundleCid: ${r.bundleCid}`
  );
}
async function actionListWorkItems({ flags }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  let items = [...state.workItems.values()].sort(
    (a, b) => compareWorkItemIds(a.id, b.id)
  );
  if (typeof flags.kind === "string") {
    items = items.filter((i) => i.kind === flags.kind.trim().toLowerCase());
  }
  if (typeof flags.parent === "string") {
    const pid = normalizeWorkItemId(flags.parent);
    items = items.filter((i) => i.parentId === pid);
  }
  if (flags.incomplete === true) {
    items = items.filter((i) => !i.complete);
  }
  printResult(flags, items, (list) => {
    if (list.length === 0) return "No work items found.";
    return list.map((wi) => {
      const active = wi.stages.filter((s) => !s.skipped);
      const cur = active.find((s) => s.status !== "approved") || active[active.length - 1];
      const stageSummary = cur ? `${cur.id}:${cur.status}` : "none";
      return `${wi.id} [${wi.kind.padEnd(7)}] ${(wi.complete ? "DONE" : "OPEN").padEnd(4)} parent=${(wi.parentId || "-").padEnd(9)} ${stageSummary.padEnd(26)} ${wi.title}`;
    }).join("\n");
  });
}
async function actionShowStatus({ flags }) {
  const ledgerDir = getLedger2(flags);
  const state = loadState2(ledgerDir);
  const effectiveModels = resolveEffectiveRoleModels(state.roleModels);
  const items = [...state.workItems.values()].sort(
    (a, b) => compareWorkItemIds(a.id, b.id)
  );
  const summary = {
    ledgerDir,
    project: state.project,
    eventCount: state.eventCount,
    roleModels: effectiveModels,
    wiki: state.wiki.latest || null,
    workItemCount: items.length,
    completedWorkItems: items.filter((i) => i.complete).length,
    workItems: items
  };
  printResult(flags, summary, (s) => {
    const lines = [
      `Project: ${s.project.slug} (${s.completedWorkItems}/${s.workItemCount} work items complete, ${s.eventCount} events)`,
      `Goal:    ${s.project.goal}`,
      `Ledger:  ${s.ledgerDir}`,
      "",
      "Role Models:"
    ];
    for (const role of SUBAGENT_ROLES) {
      const m = s.roleModels[role];
      lines.push(
        `  - ${role.padEnd(5)} ${String(m.model || "(unset)").padEnd(24)} [${m.source}]`
      );
    }
    lines.push("", "Work Items:");
    if (s.workItems.length === 0) {
      lines.push("  (none)");
    } else {
      for (const wi of s.workItems) {
        const active = wi.stages.filter((st) => !st.skipped);
        const cur = active.find((st) => st.status !== "approved") || active[active.length - 1];
        lines.push(
          `  - ${wi.id} [${wi.kind}] ${wi.complete ? "DONE" : "OPEN"} (${cur ? `${cur.id}:${cur.status}` : "-"}) ${wi.title}`
        );
      }
    }
    return lines.join("\n");
  });
}
async function runRoleCli({ roleName, description, commands, argv }) {
  const { positionals, flags } = parseArgs(argv);
  const cmd = positionals[0];
  if (!cmd || cmd === "help" || flags.help) {
    const lines = [
      `${roleName} CLI \u2014 ${description}`,
      "",
      `Usage: ${roleName} <command> [options]`,
      "",
      "Commands:"
    ];
    for (const [name5, def] of Object.entries(commands)) {
      lines.push(`  ${name5.padEnd(24)} ${def.summary}`);
    }
    lines.push(
      "",
      "Common options:",
      "  --ledger <path>          Path to project ledger directory",
      "  --project <slug>         Project slug under ~/.pmo/projects/<slug>",
      "  --json                   Output structured JSON"
    );
    console.log(lines.join("\n"));
    return;
  }
  const handler = commands[cmd];
  if (!handler) {
    const available = Object.keys(commands).join(", ");
    console.error(
      `Unknown command "${cmd}" for role "${roleName}". Available commands: ${available}`
    );
    process.exitCode = 1;
    return;
  }
  try {
    await handler.run({ flags, positionals: positionals.slice(1) });
  } catch (err) {
    if (flags.json) {
      console.error(JSON.stringify({ error: err.message }));
    } else {
      console.error(`Error: ${err.message}`);
    }
    process.exitCode = 1;
  }
}
export {
  ALL_ROLES,
  APPROVER_ROLES,
  BUILTIN_ADAPTER_NAMES,
  CURRENT_SEGMENT_FILENAME,
  DEFAULT_SEGMENT_SIZE,
  EVENTS_DIRNAME,
  LEGACY_EVENTS_FILENAME,
  ROLE_CONTEXT_TEMPLATES,
  ROLE_PROFILES,
  SNAPSHOTS_DIRNAME,
  SNAPSHOT_SCHEMA_VERSION,
  STAGES,
  STAGE_MAP,
  SUBAGENT_ROLES,
  VALID_KINDS,
  actionActivateWorkItem,
  actionAddApprover,
  actionAddDirective,
  actionCleanupDraft,
  actionCommitContext,
  actionConfigureTower,
  actionCreateWorkItem,
  actionDeactivateWorkItem,
  actionEnableStage,
  actionInitProject,
  actionListRoleModels,
  actionListWorkItems,
  actionNextAction,
  actionPauseRunner,
  actionPrepareDraft,
  actionProposeStage,
  actionReadContext,
  actionResumeRunner,
  actionReviewStage,
  actionSetRoleModel,
  actionSetStageApprovers,
  actionSetWorkItemRepo,
  actionShowStatus,
  actionShowWorkItem,
  actionUpdateWiki,
  actionWaitEvent,
  appendEvent,
  applyEventsToRawState,
  assertLedgerInitialized,
  assertValidApprovers,
  assertValidStage,
  atomicWriteFile,
  compareWorkItemIds,
  computeBytesCid,
  computeDirectoryCid,
  computeFileCid,
  computeNextAction,
  computeUnifiedDiff,
  createEmptyRawState,
  defaultTowerConfig,
  deserializeRawState,
  enforceDirectivesPiggyback,
  ensureValidStageBundle,
  finalizeState,
  formatWorkItemId,
  getContextFilePath,
  getCurrentSegmentPath,
  getDefaultProjectsDir,
  getEventsDir,
  getLatestSeq,
  getPendingDirectives,
  getPmoHome,
  getPreviousActiveStage,
  getSnapshotPath,
  getSnapshotsDir,
  getUserConfigPath,
  initContextInDraft,
  isLedgerInitialized,
  isValidRole,
  listSealedSegments,
  listSnapshots,
  loadLedgerState,
  normalizeWorkItemId,
  padSeq,
  parseArgs,
  parseJsonlFile,
  readEvents,
  readEventsAfter,
  readLatestSnapshot,
  readUserConfig,
  reduceEvents,
  resolveAdapter,
  resolveEffectiveRoleModels,
  resolveLedgerDir,
  resolveSegmentSize,
  runRoleCli,
  scaffoldProjectBundle,
  scaffoldStageBundle,
  scaffoldWorkItemBundle,
  serializeRawState,
  slugifyProjectName,
  validateActivationDeps,
  withFileLock,
  writeBundleManifest,
  writeSnapshot
};
