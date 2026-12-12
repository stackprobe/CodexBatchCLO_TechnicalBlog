function copyMergeRange(source, start, end, output, writeIndex) {
  for (let index = start; index < end; index += 1) {
    output[writeIndex] = source[index];
    writeIndex += 1;
  }
  return writeIndex;
}

function findGallopEnd(source, start, pivot, counts) {
  if (counts !== null) counts.searchComparisons += 1;
  if (source[start] >= pivot) return start;

  let low = start + 1;
  let offset = 1;
  let high = start + offset;
  while (high < source.length) {
    if (counts !== null) counts.searchComparisons += 1;
    if (source[high] >= pivot) break;

    low = high + 1;
    offset = offset * 2 + 1;
    high = start + offset;
  }
  high = Math.min(high, source.length);

  // The probes established that the boundary lies in [low, high].
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (counts !== null) counts.searchComparisons += 1;
    if (source[middle] < pivot) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

function mergeNormal(left, right, output, counts = null) {
  let leftIndex = 0;
  let rightIndex = 0;
  let writeIndex = 0;
  if (counts !== null) {
    counts.normalComparisons = 0;
    counts.searchComparisons = 0;
  }

  while (leftIndex < left.length && rightIndex < right.length) {
    if (counts !== null) counts.normalComparisons += 1;
    if (left[leftIndex] < right[rightIndex]) {
      output[writeIndex] = left[leftIndex];
      leftIndex += 1;
    } else {
      output[writeIndex] = right[rightIndex];
      rightIndex += 1;
    }
    writeIndex += 1;
  }

  writeIndex = copyMergeRange(left, leftIndex, left.length, output, writeIndex);
  writeIndex = copyMergeRange(right, rightIndex, right.length, output, writeIndex);
  if (counts !== null) counts.writes = writeIndex;
}

function mergeGalloping(left, right, output, counts = null) {
  let leftIndex = 0;
  let rightIndex = 0;
  let writeIndex = 0;
  let previousLeft = false;
  let consecutive = 0;
  if (counts !== null) {
    counts.normalComparisons = 0;
    counts.searchComparisons = 0;
  }

  while (leftIndex < left.length && rightIndex < right.length) {
    if (counts !== null) counts.normalComparisons += 1;
    const takeLeft = left[leftIndex] < right[rightIndex];
    if (takeLeft) {
      output[writeIndex] = left[leftIndex];
      leftIndex += 1;
    } else {
      output[writeIndex] = right[rightIndex];
      rightIndex += 1;
    }
    writeIndex += 1;

    consecutive = takeLeft === previousLeft ? consecutive + 1 : 1;
    previousLeft = takeLeft;
    if (consecutive === 8 && leftIndex < left.length && rightIndex < right.length) {
      if (takeLeft) {
        const end = findGallopEnd(left, leftIndex, right[rightIndex], counts);
        writeIndex = copyMergeRange(left, leftIndex, end, output, writeIndex);
        leftIndex = end;
      } else {
        const end = findGallopEnd(right, rightIndex, left[leftIndex], counts);
        writeIndex = copyMergeRange(right, rightIndex, end, output, writeIndex);
        rightIndex = end;
      }
      consecutive = 0;
    }
  }

  writeIndex = copyMergeRange(left, leftIndex, left.length, output, writeIndex);
  writeIndex = copyMergeRange(right, rightIndex, right.length, output, writeIndex);
  if (counts !== null) counts.writes = writeIndex;
}

function findFirstMergeMismatch(output, expectedLength) {
  for (let index = 0; index < expectedLength; index += 1) {
    if (output[index] !== index) return index;
  }
  return -1;
}


const SEED = 20261213;
const TRIAL_PAIRS = 30;
const WARMUP_PAIRS = 20;
const MAX_REPETITIONS = 1024;
const CONDITION_LIMIT_MS = 120_000;
const EXPERIMENT_LIMIT_MS = 1_800_000;
const MAX_BUFFER_BYTES = 9 * 1024 * 1024;
const NORMAL = "mergeNormal";
const GALLOPING = "mergeGalloping";

function makeSchedule() {
  let state = SEED;
  function shuffle(items) {
    for (let i = items.length - 1; i > 0; i--) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      const j = (state >>> 0) % (i + 1);
      [items[i], items[j]] = [items[j], items[i]];
    }
  }

  const conditions = [];
  for (const k of [1024, 16384, 262144]) {
    for (const r of new Set([1, 2, 4, 8, 16, 32, 128, 1024, k])) {
      conditions.push({ k, r, name: `k=${k},r=${r}` });
    }
  }
  shuffle(conditions);
  for (const condition of conditions) {
    const first = Array.from({ length: TRIAL_PAIRS }, (_, i) =>
      i < TRIAL_PAIRS / 2 ? NORMAL : GALLOPING
    );
    shuffle(first);
    condition.trialOrders = first.map((name) =>
      name === NORMAL ? [NORMAL, GALLOPING] : [GALLOPING, NORMAL]
    );
  }
  return conditions;
}

function expectEqual(actual, expected, reason, details = {}) {
  if (actual !== expected) {
    throw Object.assign(new Error(reason), { actual, expected, ...details });
  }
}

function makeInput(k, r) {
  const sideLength = 2 * k + 1;
  const length = 4 * k + 2;
  const bytes = 2 * length * Uint32Array.BYTES_PER_ELEMENT;
  expectEqual(bytes <= MAX_BUFFER_BYTES, true, "buffer limit exceeded", { bytes });

  const left = new Uint32Array(sideLength);
  const right = new Uint32Array(sideLength);
  const output = new Uint32Array(length);
  let value = 0;
  let leftUsed = 0;
  let rightUsed = 0;
  let inversions = 0;
  let previousSide = null;
  let runLength = 0;
  const runLengths = {};

  function recordRun() {
    runLengths[runLength] = (runLengths[runLength] ?? 0) + 1;
  }

  function append(side, count) {
    if (side !== previousSide) {
      if (runLength > 0) recordRun();
      previousSide = side;
      runLength = 0;
    }
    runLength += count;
    for (let i = 0; i < count; i++) {
      if (side === "A") {
        inversions += rightUsed;
        left[leftUsed++] = value++;
      } else {
        right[rightUsed++] = value++;
      }
    }
  }

  for (let offset = 0; offset < k; offset += r) {
    append("A", r);
    append("B", r);
  }
  for (let offset = 0; offset < k; offset += r) {
    append("B", r);
    append("A", r);
  }
  append("A", 1);
  append("B", 1);
  recordRun();

  expectEqual(leftUsed, left.length, "left input length");
  expectEqual(rightUsed, right.length, "right input length");
  expectEqual(value, length, "input value count");
  expectEqual(inversions, 2 * k * k + 2 * k, "inversion count");
  expectEqual(runLength, 1, "trailing run length");
  expectEqual(right[right.length - 1], length - 1, "last key");
  expectEqual(left[left.length - 1], length - 2, "penultimate key");
  for (const [side, input] of [["A", left], ["B", right]]) {
    let previous = -1;
    for (let i = 0; i < input.length; i++) {
      const key = input[i];
      if (key <= previous || key >= length) {
        throw Object.assign(new Error("input order or range"), {
          side, index: i, actual: key, minimum: previous + 1, maximum: length - 1,
        });
      }
      previous = key;
    }
  }

  const bufferBytes = left.byteLength + right.byteLength + output.byteLength;
  return { left, right, output, bufferBytes, inversions, runLength, runLengths };
}

function clockResolutionMs() {
  let previous = performance.now();
  let minimum = Infinity;
  for (let i = 0; i < 10_000; i++) {
    const current = performance.now();
    const delta = current - previous;
    if (delta > 0 && delta < minimum) minimum = delta;
    previous = current;
  }
  return Number.isFinite(minimum) ? minimum : null;
}

function runCondition(condition, measure, experimentStart, targetMs) {
  const { k, r, name, trialOrders } = condition;
  const conditionStart = performance.now();
  const result = {
    ...condition,
    checksPassed: false,
    timingStatus: "pending",
    batchRepetitions: null,
    completedTrials: 0,
    invalidTrials: [],
  };
  let context = { stage: "input" };

  function record(reason, details = {}) {
    return {
      ...context,
      conditionElapsedMs: performance.now() - conditionStart,
      reason,
      ...details,
    };
  }

  function stopTiming(reason) {
    result.timingStatus = reason;
    result.stop = record(reason);
  }

  function timeLimit() {
    const now = performance.now();
    if (now - experimentStart >= EXPERIMENT_LIMIT_MS) return "experiment time limit";
    if (now - conditionStart >= CONDITION_LIMIT_MS) return "condition time limit";
    return null;
  }

  function timingExpired() {
    const reason = timeLimit();
    if (reason === null) return false;
    stopTiming(reason);
    return true;
  }

  try {
    const { left, right, output, bufferBytes, inversions, runLength, runLengths } =
      makeInput(k, r);
    Object.assign(result, {
      length: output.length, bufferBytes, inversions, trailingRunLength: runLength,
      runLengths, blockBoundaryRunLength: 2 * r, finalABoundaryRunLength: r + 1,
    });

    const algorithms = { [NORMAL]: mergeNormal, [GALLOPING]: mergeGalloping };

    function verifyOutput() {
      const index = findFirstMergeMismatch(output, output.length);
      if (index !== -1) {
        expectEqual(output[index], index, "output mismatch", { index });
        throw Object.assign(new Error("unexpected mismatch index"), { index });
      }
    }

    const countsByAlgorithm = {};
    for (const algorithm of [NORMAL, GALLOPING]) {
      context = { stage: "counting", algorithm };
      const counts = {};
      output.fill(output.length);
      algorithms[algorithm](left, right, output, counts);
      verifyOutput();
      expectEqual(counts.writes, output.length, "output writes");
      if (algorithm === NORMAL) {
        expectEqual(counts.normalComparisons, output.length - 1, "normal comparisons");
        expectEqual(counts.searchComparisons, 0, "search comparisons");
      } else {
        for (const metric of ["normalComparisons", "searchComparisons"]) {
          const count = counts[metric];
          if (!Number.isSafeInteger(count) || count < 0) {
            throw Object.assign(new Error("invalid comparison count"), {
              metric, expected: "nonnegative safe integer", actual: count,
            });
          }
        }
      }
      countsByAlgorithm[algorithm] = {
        ...counts,
        keyComparisons: counts.normalComparisons + counts.searchComparisons,
      };
    }
    result.counts = countsByAlgorithm;

    for (const algorithm of [NORMAL, GALLOPING]) {
      context = { stage: "untimed verification", algorithm };
      if (timingExpired()) return result;
      output.fill(output.length);
      algorithms[algorithm](left, right, output);
      verifyOutput();
    }
    result.checksPassed = true;

    if (targetMs === null) {
      context = { stage: "clock probe" };
      stopTiming("no positive clock step");
      return result;
    }

    for (let i = 0; i < WARMUP_PAIRS; i++) {
      const order = i % 2 === 0 ? [NORMAL, GALLOPING] : [GALLOPING, NORMAL];
      for (const algorithm of order) {
        context = { stage: "warmup", trial: i + 1, order, algorithm, repetitions: 1 };
        if (timingExpired()) return result;
        algorithms[algorithm](left, right, output);
        if (timingExpired()) return result;
      }
    }

    function measureBatch(algorithm, repetitions, trial) {
      const merge = algorithms[algorithm];
      let elapsedMs;
      function batch() {
        // The host records main-trial times. These readings test the batch threshold.
        const start = performance.now();
        for (let i = 0; i < repetitions; i++) merge(left, right, output);
        elapsedMs = performance.now() - start;
      }

      output.fill(output.length);
      if (trial === null) {
        batch();
      } else {
        measure(name, algorithm, trial, batch);
      }
      context.elapsedMs = elapsedMs;
      if (!Number.isFinite(elapsedMs)) throw new Error("batch did not run synchronously");
      verifyOutput();
      return elapsedMs;
    }

    const calibrationOrder = [NORMAL, GALLOPING];
    for (let repetitions = 1; repetitions <= MAX_REPETITIONS; repetitions *= 2) {
      const elapsed = [];
      for (const algorithm of calibrationOrder) {
        context = { stage: "calibration", order: calibrationOrder, algorithm, repetitions };
        if (timingExpired()) return result;
        elapsed.push(measureBatch(algorithm, repetitions, null));
        if (timingExpired()) return result;
      }
      if (elapsed.every((ms) => ms >= targetMs)) {
        result.batchRepetitions = repetitions;
        break;
      }
      if (elapsed.some((ms) => ms > 250) || repetitions === MAX_REPETITIONS) {
        context.calibrationElapsedMs = { [NORMAL]: elapsed[0], [GALLOPING]: elapsed[1] };
        stopTiming(elapsed.some((ms) => ms > 250)
          ? "calibration batch exceeded 250 ms"
          : "calibration repetition limit");
        return result;
      }
    }

    const repetitions = result.batchRepetitions;
    for (const [index, order] of trialOrders.entries()) {
      const trial = index + 1;
      const elapsedMs = {};
      for (const algorithm of order) {
        context = { stage: "trial", trial, order, algorithm, repetitions };
        if (timingExpired()) return result;
        elapsedMs[algorithm] = measureBatch(algorithm, repetitions, trial);
        if (algorithm === order[0] && timingExpired()) return result;
      }
      result.completedTrials++;
      const belowTarget = order.filter((algorithm) => elapsedMs[algorithm] < targetMs);
      if (belowTarget.length > 0) {
        result.invalidTrials.push({
          trial, order, repetitions, elapsedMs, algorithms: belowTarget,
          reason: "batch below target duration",
        });
      }
      if (timingExpired()) return result;
    }
    result.timingStatus = result.invalidTrials.length === 0 ? "complete" : "invalid pairs";
  } catch (error) {
    result.checksPassed = false;
    result.timingStatus = "failed";
    const { message = String(error), ...details } = error ?? {};
    result.failure = record(message, details);
  }
  return result;
}

export function run(measure) {
  const start = performance.now();
  const minimumClockStepMs = clockResolutionMs();
  const targetMs = minimumClockStepMs === null ? null : Math.max(5, 20 * minimumClockStepMs);
  const schedule = makeSchedule();
  const conditions = [];
  for (const condition of schedule) {
    if (performance.now() - start >= EXPERIMENT_LIMIT_MS) {
      conditions.push({
        ...condition,
        checksPassed: false,
        timingStatus: "not started",
        stop: { stage: "schedule", reason: "experiment time limit" },
      });
    } else {
      conditions.push(runCondition(condition, measure, start, targetMs));
    }
  }
  return {
    checksPassed: conditions.every((condition) => condition.checksPassed),
    seed: SEED,
    minimumClockStepMs,
    targetMs,
    conditions,
  };
}
