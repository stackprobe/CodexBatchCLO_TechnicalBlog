function linearInsertionSort(values, collectCounts = false) {
  return sortByInsertion(values, findLinearInsertionIndex, collectCounts);
}

function exponentialInsertionSort(values, collectCounts = false) {
  return sortByInsertion(values, findExponentialInsertionIndex, collectCounts);
}

function sortByInsertion(values, findInsertionIndex, collectCounts) {
  const counts = collectCounts ? {
    comparisons: 0,
    shifts: 0,
    comparisonsByInsertion: new Uint32Array(values.length),
    shiftsByInsertion: new Uint32Array(values.length),
  } : null;

  for (let i = 1; i < values.length; i += 1) {
    const value = values[i];
    const previousComparisons = counts === null ? 0 : counts.comparisons;
    const insertionIndex = findInsertionIndex(values, i, value, counts);

    for (let j = i; j > insertionIndex; j -= 1) {
      values[j] = values[j - 1];
    }
    values[insertionIndex] = value;

    if (counts !== null) {
      const shifts = i - insertionIndex;
      counts.shifts += shifts;
      counts.shiftsByInsertion[i] = shifts;
      counts.comparisonsByInsertion[i] = counts.comparisons - previousComparisons;
    }
  }

  return counts;
}

function findLinearInsertionIndex(values, sortedLength, value, counts) {
  for (let index = sortedLength - 1; index >= 0; index -= 1) {
    if (counts !== null) {
      counts.comparisons += 1;
    }
    if (values[index] <= value) {
      return index + 1;
    }
  }
  return 0;
}

function findExponentialInsertionIndex(values, sortedLength, value, counts) {
  let distance = 1;
  let rightBoundary = sortedLength;

  while (true) {
    const index = sortedLength - distance;
    if (counts !== null) {
      counts.comparisons += 1;
    }
    if (values[index] <= value) {
      // Exclude both boundaries because their positions are already known.
      let low = index + 1;
      let high = rightBoundary - 1;
      while (low <= high) {
        const middle = low + Math.floor((high - low) / 2);
        if (counts !== null) {
          counts.comparisons += 1;
        }
        if (values[middle] <= value) {
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      return low;
    }
    if (index === 0) {
      return 0;
    }

    rightBoundary = index;
    distance = Math.min(distance * 2, sortedLength);
  }
}

function referenceSort(values) {
  const sorted = values.slice();
  sorted.sort();
  return sorted;
}


const SEED = 20261212;
const PREFIX_LENGTH = 64;
const MIB = 1024 * 1024;
const BUFFER_LIMIT = 64 * MIB;
const MAX_BATCH_SIZE = 256;
const CALIBRATION_TARGET_MS = 10;
const MAX_BATCH_MS = 1000;
const BLOCK_ORDERS = [
  [0, 1, 3, 2],
  [1, 2, 0, 3],
  [2, 3, 1, 0],
  [3, 0, 2, 1],
];

function expectedDistance(i, k, distribution) {
  if (i < PREFIX_LENGTH) return 0;
  if (distribution === "uniform") return k;
  return (i - PREFIX_LENGTH) % 2 === 0 ? 1 : 2 * k - 1;
}

function addFrequency(tree, value, delta) {
  for (let index = value + 1; index < tree.length; index += index & -index) {
    tree[index] += delta;
  }
}

function frequencyBelow(tree, value) {
  let count = 0;
  for (let index = value; index > 0; index -= index & -index) {
    count += tree[index];
  }
  return count;
}

function selectRemainingValue(tree, rank) {
  // Both specified array lengths are powers of two.
  let index = 0;
  for (let step = tree.length - 1; step > 0; step >>>= 1) {
    const next = index + step;
    if (next < tree.length && tree[next] < rank) {
      rank -= tree[next];
      index = next;
    }
  }
  return index;
}

function expectEqual(metric, actual, expected, index) {
  if (actual === expected) return;
  const error = new Error(`${metric}: expected ${expected}, got ${actual}`);
  error.details = { metric, index, expected, actual };
  throw error;
}

function fillInput(values, tree, k, distribution) {
  // Initially each value is available once, so each node stores its interval size.
  for (let index = 1; index < tree.length; index++) {
    tree[index] = index & -index;
  }
  for (let i = values.length - 1; i >= 0; i--) {
    const rank = i + 1 - expectedDistance(i, k, distribution);
    const value = selectRemainingValue(tree, rank);
    values[i] = value;
    addFrequency(tree, value, -1);
  }
}

function checkInput(values, tree, k, distribution, inversions) {
  tree.fill(0);
  let totalDistance = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value < 0 || value >= values.length) {
      expectEqual("input value in range", value, `0..${values.length - 1}`, i);
    }
    const smaller = frequencyBelow(tree, value);
    const atMost = frequencyBelow(tree, value + 1);
    expectEqual("previous occurrences", atMost - smaller, 0, i);
    const distance = i - atMost;
    expectEqual("input distance", distance, expectedDistance(i, k, distribution), i);
    totalDistance += distance;
    addFrequency(tree, value, 1);
  }
  expectEqual("input inversions", totalDistance, inversions);
}

function checkSorted(values) {
  for (let i = 0; i < values.length; i++) {
    expectEqual("sorted value", values[i], i, i);
  }
}

function checkCounts(counts, n, k, condition, inversions) {
  const { comparisons, shifts, comparisonsByInsertion, shiftsByInsertion } = counts;
  expectEqual("comparison counter length", comparisonsByInsertion.length, n);
  expectEqual("shift counter length", shiftsByInsertion.length, n);
  expectEqual("first comparison counter", comparisonsByInsertion[0], 0, 0);
  expectEqual("first shift counter", shiftsByInsertion[0], 0, 0);

  const byDistance = new Map();
  let comparisonSum = 0;
  for (let i = 1; i < n; i++) {
    const distance = expectedDistance(i, k, condition.distribution);
    expectEqual("insertion shifts", shiftsByInsertion[i], distance, i);
    const count = comparisonsByInsertion[i];
    if (condition.algorithm === "linear") {
      expectEqual("insertion comparisons", count, distance + 1, i);
    } else if (count < 1) {
      expectEqual("minimum insertion comparisons", count, 1, i);
    }
    comparisonSum += count;

    if (!byDistance.has(distance)) byDistance.set(distance, new Map());
    const frequencies = byDistance.get(distance);
    frequencies.set(count, (frequencies.get(count) ?? 0) + 1);
  }
  expectEqual("total shifts", shifts, inversions);
  expectEqual("total comparisons from insertion counters", comparisons, comparisonSum);
  if (condition.algorithm === "linear") {
    expectEqual("total linear comparisons", comparisons, inversions + n - 1);
  }

  const distanceCounts = Array.from(byDistance, ([distance, frequencies]) => {
    const histogram = Array.from(frequencies, ([comparisons, insertions]) => ({
      comparisons,
      insertions,
    })).sort((a, b) => a.comparisons - b.comparisons);
    return {
      distance,
      insertions: histogram.reduce((total, bin) => total + bin.insertions, 0),
      minComparisons: histogram[0].comparisons,
      maxComparisons: histogram[histogram.length - 1].comparisons,
      histogram,
    };
  }).sort((a, b) => a.distance - b.distance);
  return { comparisons, shifts, distanceCounts };
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

export function run(measure) {
  const result = {
    checksPassed: false,
    seed: SEED,
    counts: [],
    trials: [],
    timingGroups: [],
    peakBufferMiB: {},
    failures: [],
  };
  const groups = [];
  let state = SEED;
  let sourceBytes = 0;
  let context = { stage: "input" };

  function shuffled(items) {
    const order = items.slice();
    for (let i = order.length - 1; i > 0; i--) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const j = Math.floor((state / 4294967296) * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  }

  function checkBufferLimit(bytes) {
    if (bytes > BUFFER_LIMIT) {
      throw new RangeError(`TypedArray buffers would use ${bytes} bytes (limit ${BUFFER_LIMIT})`);
    }
  }

  function recordBufferUsage(bytes) {
    checkBufferLimit(bytes);
    const { stage } = context;
    result.peakBufferMiB[stage] = Math.max(result.peakBufferMiB[stage] ?? 0, bytes / MIB);
  }

  function buildGroup(n, k) {
    const inversions = (n - PREFIX_LENGTH) * k;
    const sources = {};
    const valueBytes = n * Int32Array.BYTES_PER_ELEMENT;
    const treeBytes = (n + 1) * Int32Array.BYTES_PER_ELEMENT;
    context = { stage: "input", n, k };
    checkBufferLimit(sourceBytes + treeBytes);
    const tree = new Int32Array(n + 1);
    for (const distribution of ["uniform", "alternating"]) {
      context = { stage: "input", n, k, distribution };
      checkBufferLimit(sourceBytes + valueBytes + tree.byteLength);
      const values = new Int32Array(n);
      sourceBytes += values.byteLength;
      recordBufferUsage(sourceBytes + tree.byteLength);
      fillInput(values, tree, k, distribution);
      checkInput(values, tree, k, distribution, inversions);
      sources[distribution] = values;
    }

    const conditions = [];
    for (const [algorithm, sort] of [
      ["linear", linearInsertionSort],
      ["exponential", exponentialInsertionSort],
    ]) {
      for (const [distribution, source] of Object.entries(sources)) {
        conditions.push({
          id: conditions.length,
          name: `n=${n},k=${k},${distribution}`,
          algorithm,
          distribution,
          source,
          sort,
        });
      }
    }
    const timing = { n, k, batchSize: null, completedBlocks: 0, status: "pending" };
    result.timingGroups.push(timing);
    return { n, k, inversions, conditions, timing };
  }

  function countGroup({ n, k, inversions, conditions }) {
    for (const condition of conditions) {
      const { algorithm, distribution, source, sort } = condition;
      context = { stage: "counts", n, k, algorithm, distribution, batchSize: 1 };
      const counterBytes = 2 * n * Uint32Array.BYTES_PER_ELEMENT;
      checkBufferLimit(sourceBytes + source.byteLength + counterBytes);
      const copy = new Int32Array(n);
      copy.set(source);
      const counts = sort(copy, true);
      recordBufferUsage(sourceBytes + copy.byteLength
        + counts.comparisonsByInsertion.byteLength + counts.shiftsByInsertion.byteLength);
      checkSorted(copy);
      result.counts.push({ n, k, algorithm, distribution, ...checkCounts(
        counts, n, k, condition, inversions,
      ) });
    }
  }

  function stopTiming(group, reason) {
    group.timing.status = "unavailable";
    group.timing.reason = reason;
    result.failures.push({ ...context, seed: SEED, reason });
  }

  function runBlocks(group, stage, batchSize, blockCount) {
    const { n, k, conditions } = group;
    context = { stage, n, k, batchSize };
    checkBufferLimit(sourceBytes + conditions[0].source.byteLength * batchSize);
    const copies = Array.from({ length: batchSize }, () => new Int32Array(n));
    recordBufferUsage(sourceBytes + copies.reduce((bytes, copy) => bytes + copy.byteLength, 0));
    const samples = conditions.map(() => []);
    let block = 0;

    while (block < blockCount) {
      const labels = shuffled(conditions);
      for (const order of shuffled(BLOCK_ORDERS)) {
        block++;
        for (let i = 0; i < order.length; i++) {
          const { id, name, algorithm, distribution, source, sort } = labels[order[i]];
          context = { stage, n, k, algorithm, distribution, block, batchSize };
          for (const copy of copies) copy.set(source);
          const conditionName = stage === "measurement"
            ? name
            : `${name},${stage},B=${batchSize}`;
          result.trials.push({ ...context, conditionName, position: i + 1 });
          // The host measures the callback and supplies elapsed milliseconds for calibration.
          const elapsedMs = measure(conditionName, algorithm, block, () => {
            for (const copy of copies) sort(copy);
          });
          for (let copyIndex = 0; copyIndex < copies.length; copyIndex++) {
            context.copy = copyIndex + 1;
            checkSorted(copies[copyIndex]);
          }
          delete context.copy;

          if (typeof elapsedMs === "number") {
            if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
              throw new RangeError(`Invalid elapsed time from measure: ${elapsedMs}`);
            }
            if (elapsedMs > MAX_BATCH_MS) {
              stopTiming(group, "batch exceeded 1000 ms");
              return null;
            }
            if (stage === "measurement" && elapsedMs === 0) {
              stopTiming(group, "zero elapsed time in measurement");
              return null;
            }
            samples[id].push(elapsedMs);
          } else if (stage === "measurement") {
            stopTiming(group, "measure did not return elapsed milliseconds");
            return null;
          }
        }
        if (stage === "measurement") group.timing.completedBlocks = block;
      }
    }
    return samples;
  }

  try {
    for (const n of [4096, 16384]) {
      for (const k of [2, 8, 32]) groups.push(buildGroup(n, k));
    }
    for (const group of groups) countGroup(group);

    for (const group of shuffled(groups)) runBlocks(group, "calibration-warmup", 1, 8);
    for (const group of shuffled(groups)) {
      if (group.timing.status !== "pending") continue;
      for (let batchSize = 1; batchSize <= MAX_BATCH_SIZE; batchSize *= 2) {
        const samples = runBlocks(group, "calibration", batchSize, 4);
        if (samples === null) break;
        context = { stage: "calibration", n: group.n, k: group.k, batchSize };
        if (samples.some((values) => values.length !== 4)) {
          stopTiming(group, "measure did not return elapsed milliseconds for all calibration trials");
          break;
        }
        if (samples.every((values) => median(values) >= CALIBRATION_TARGET_MS)) {
          group.timing.batchSize = batchSize;
          group.timing.status = "calibrated";
          break;
        }
        if (batchSize === MAX_BATCH_SIZE) stopTiming(group, "calibration target was not reached");
      }
    }
    for (const group of shuffled(groups)) {
      if (group.timing.status === "calibrated") {
        runBlocks(group, "measurement-warmup", group.timing.batchSize, 8);
      }
    }
    for (const group of shuffled(groups)) {
      if (group.timing.status === "calibrated"
        && runBlocks(group, "measurement", group.timing.batchSize, 24) !== null) {
        group.timing.status = "complete";
      }
    }
    result.checksPassed = true;
  } catch (error) {
    result.failures.push({
      ...context,
      seed: SEED,
      reason: error?.message ?? String(error),
      errorName: error?.name,
      ...error?.details,
    });
  }

  return result;
}
