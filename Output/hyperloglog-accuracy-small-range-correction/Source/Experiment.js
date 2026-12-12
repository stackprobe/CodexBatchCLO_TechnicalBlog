function mix64(value) {
  const first = BigInt.asUintN(64, (value ^ (value >> 30n)) * 0xBF58476D1CE4E5B9n);
  const second = BigInt.asUintN(64, (first ^ (first >> 27n)) * 0x94D049BB133111EBn);
  return second ^ (second >> 31n);
}

function hllRank(suffix, q) {
  let rank = 1;
  for (let bit = 1n << BigInt(q - 1); bit !== 0n; bit >>= 1n) {
    if ((suffix & bit) !== 0n) {
      break;
    }
    rank += 1;
  }
  return rank;
}

function buildHllRegisters(input, m, seed) {
  const registers = new Uint8Array(m);
  const q = 64 - Math.log2(m);
  const suffixBits = BigInt(q);
  const suffixMask = (1n << suffixBits) - 1n;
  const mixedSeed = mix64(BigInt(seed));

  for (const value of input) {
    const hash = mix64(mixedSeed ^ BigInt(value));
    const index = Number(hash >> suffixBits);
    const rank = hllRank(hash & suffixMask, q);
    if (rank > registers[index]) {
      registers[index] = rank;
    }
  }
  return registers;
}

function selectHllEstimate(rawEstimate, zeroCount, m) {
  const correctionApplied = zeroCount > 0 && rawEstimate <= 2.5 * m;
  const correctedEstimate = correctionApplied ? m * Math.log(m / zeroCount) : rawEstimate;
  return { correctedEstimate, correctionApplied };
}

function estimateHll(registers) {
  const m = registers.length;
  let inversePowerSum = 0;
  let zeroCount = 0;
  for (const rank of registers) {
    inversePowerSum += 2 ** (-rank);
    if (rank === 0) {
      zeroCount += 1;
    }
  }

  const alpha = 0.7213 / (1 + 1.079 / m);
  const rawEstimate = (alpha * m * m) / inversePowerSum;
  const { correctedEstimate, correctionApplied } = selectHllEstimate(rawEstimate, zeroCount, m);
  return { rawEstimate, zeroCount, correctedEstimate, correctionApplied };
}

function countDistinctExact(input) {
  return new Set(input).size;
}


export function run(measure) {
  const seed = 0;
  const seedsPerCondition = 100;
  const registerCounts = [256, 1024, 4096];
  const ratios = [1 / 8, 1 / 2, 1, 2, 2.5, 3, 4, 8];
  const conditions = registerCounts.flatMap((m) => ratios.map((ratio) => ({
    name: `m=${m}, n/m=${ratio}`,
    m,
    ratio,
    n: m * ratio,
    plannedTrials: seedsPerCondition,
    trials: [],
  })));
  let stage = "preflight";
  let condition = null;
  let activeSeed = null;
  let completedTrials = 0;

  function expectEqual(actual, expected, label) {
    if (actual !== expected) {
      throw new Error(`${label}: expected ${expected}, observed ${actual}`);
    }
  }

  function checkEstimateSelection(rawEstimate, zeroCount, m, applied, expected) {
    const result = selectHllEstimate(rawEstimate, zeroCount, m);
    const label = `estimate selection (E=${rawEstimate}, V=${zeroCount})`;
    expectEqual(result.correctionApplied, applied, `${label} flag`);
    expectEqual(result.correctedEstimate, expected, `${label} estimate`);
  }

  function checkBoundaries(m) {
    const q = 64 - Math.log2(m);
    const empty = estimateHll(buildHllRegisters(new Uint32Array(0), m, seed));
    expectEqual(empty.zeroCount, m, "empty input zero count");
    expectEqual(empty.correctedEstimate, 0, "empty input corrected estimate");
    expectEqual(empty.correctionApplied, true, "empty input correction flag");
    expectEqual(hllRank(0n, q), q + 1, "all-zero suffix rank");
    expectEqual(hllRank(1n << BigInt(q - 1), q), 1, "leading-one suffix rank");

    // The hash of input 0 with seed 0 has a zero index and suffix.
    const singleton = buildHllRegisters(Uint32Array.of(0), m, seed);
    expectEqual(singleton.length, m, "singleton register count");
    expectEqual(singleton[0], q + 1, "singleton register at index zero");
    expectEqual(estimateHll(singleton).zeroCount, m - 1, "singleton zero count");

    const threshold = 2.5 * m;
    const spacing = 2 * m * Number.EPSILON;
    const corrected = m * Math.log(2);
    checkEstimateSelection(m, 0, m, false, m);
    checkEstimateSelection(threshold - spacing, m / 2, m, true, corrected);
    checkEstimateSelection(threshold, m / 2, m, true, corrected);
    checkEstimateSelection(threshold + spacing, m / 2, m, false, threshold + spacing);
  }

  function checkTrial(registers, estimate, m, q) {
    if (!(registers instanceof Uint8Array)) {
      throw new Error("registers must be a Uint8Array");
    }
    expectEqual(registers.length, m, "register count");
    let observedZeros = 0;
    for (const rank of registers) {
      if (rank > q + 1) {
        throw new Error(`register rank ${rank} exceeds ${q + 1}`);
      }
      if (rank === 0) observedZeros += 1;
    }
    expectEqual(estimate.zeroCount, observedZeros, "zero count");
    for (const value of [estimate.rawEstimate, estimate.correctedEstimate]) {
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`expected a finite positive estimate, observed ${value}`);
      }
    }
    const shouldApply = observedZeros > 0 && estimate.rawEstimate <= 2.5 * m;
    expectEqual(estimate.correctionApplied, shouldApply, "correction flag");
    if (!shouldApply) {
      expectEqual(estimate.correctedEstimate, estimate.rawEstimate, "uncorrected estimate selection");
    }
  }

  try {
    for (const m of registerCounts) {
      condition = `m=${m}`;
      checkBoundaries(m);
    }

    for (const [index, result] of conditions.entries()) {
      const { name, m, n, trials } = result;
      const q = 64 - Math.log2(m);
      condition = name;
      activeSeed = null;
      stage = "input";
      const input = new Uint32Array(n);
      for (let i = 0; i < input.length; i += 1) input[i] = i;
      result.inputBytes = input.byteLength;
      stage = "exact-count";
      result.exactCount = countDistinctExact(input);
      expectEqual(result.exactCount, n, "exact distinct count");

      let registers;
      let estimate;
      const estimateSharedRegisters = () => {
        registers = buildHllRegisters(input, m, activeSeed);
        estimate = estimateHll(registers);
      };

      // Trial numbering starts at 1 for each condition after its warm-up.
      for (const warmupSeed of [100, 101]) {
        stage = "warm-up";
        activeSeed = warmupSeed;
        estimateSharedRegisters();
        checkTrial(registers, estimate, m, q);
        registers = undefined;
      }

      for (let trial = 1; trial <= seedsPerCondition; trial += 1) {
        const offset = index % 2 === 0 ? trial - 1 : seedsPerCondition - trial;
        activeSeed = seed + offset;
        stage = "measure";
        measure(name, "HyperLogLog (shared registers)", trial, estimateSharedRegisters);
        stage = "trial-check";
        checkTrial(registers, estimate, m, q);
        result.registerBytes = registers.byteLength;
        registers = undefined;
        trials.push({
          seed: activeSeed,
          rawEstimate: estimate.rawEstimate,
          zeroCount: estimate.zeroCount,
          correctedEstimate: estimate.correctedEstimate,
          correctionApplied: estimate.correctionApplied,
        });
        completedTrials += 1;
      }
    }
    return { checksPassed: true, seed, conditions };
  } catch (error) {
    return {
      checksPassed: false,
      seed,
      conditions,
      failure: {
        stage,
        condition,
        seed: activeSeed,
        completedTrials,
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
