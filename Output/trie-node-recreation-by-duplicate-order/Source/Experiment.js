function buildSegmentedTrie(input, width, count = false) {
  if (!Number.isSafeInteger(width) || width < 1) {
    throw new RangeError("width must be a positive safe integer");
  }
  return buildTrieByWidth(input, width, count);
}

function buildSharedTrie(input, count = false) {
  return buildTrieByWidth(input, Math.max(1, input.length), count);
}

function buildTrieByWidth(input, width, count) {
  const stats = count ? {
    createdByDepth: Array(11).fill(0),
    totalCreated: 0,
    lookups: 0,
    misses: 0,
    peakRetainedNodes: 0,
  } : undefined;

  for (let start = 0; start < input.length;) {
    const end = start + Math.min(width, input.length - start);
    const created = insertTrieRange(input, start, end, stats);
    if (stats) {
      stats.totalCreated += created;
      stats.misses += created;
      stats.peakRetainedNodes = Math.max(stats.peakRetainedNodes, 1 + created);
    }
    start = end;
  }

  return stats;
}

function insertTrieRange(input, start, end, stats) {
  const root = new Map();
  let created = 0;

  for (let index = start; index < end; index++) {
    const word = input[index];
    let node = root;
    for (let offset = 0; offset < word.length; offset++) {
      const character = word[offset];
      let child = node.get(character);
      if (stats) {
        stats.lookups++;
      }
      if (child === undefined) {
        child = new Map();
        node.set(character, child);
        if (stats) {
          stats.createdByDepth[offset + 1]++;
          created++;
        }
      }
      node = child;
    }
  }

  return created;
}

function referencePrefixCounts(input, width) {
  if (!Number.isSafeInteger(width) || width < 1) {
    throw new RangeError("width must be a positive safe integer");
  }

  const intervalsByPrefix = new Map();
  let peakRetainedNodes = 0;
  let lookups = 0;

  for (let start = 0; start < input.length;) {
    const end = start + Math.min(width, input.length - start);
    const prefixes = new Set();
    for (let index = start; index < end; index++) {
      const word = input[index];
      lookups += word.length;
      for (let depth = 1; depth <= word.length; depth++) {
        prefixes.add(word.slice(0, depth));
      }
    }
    peakRetainedNodes = Math.max(peakRetainedNodes, 1 + prefixes.size);
    for (const prefix of prefixes) {
      intervalsByPrefix.set(prefix, (intervalsByPrefix.get(prefix) ?? 0) + 1);
    }
    start = end;
  }

  const createdByDepth = Array(11).fill(0);
  const sharedCreatedByDepth = Array(11).fill(0);
  const recreatedByDepth = Array(11).fill(0);
  let totalCreated = 0;
  let totalRecreated = 0;
  for (const [prefix, intervalCount] of intervalsByPrefix) {
    const depth = prefix.length;
    createdByDepth[depth] += intervalCount;
    sharedCreatedByDepth[depth]++;
    recreatedByDepth[depth] += intervalCount - 1;
    totalCreated += intervalCount;
    totalRecreated += intervalCount - 1;
  }

  return {
    createdByDepth,
    sharedCreatedByDepth,
    recreatedByDepth,
    totalCreated,
    totalRecreated,
    lookups,
    misses: totalCreated,
    peakRetainedNodes,
    intervalsByPrefix,
  };
}


export function run(measure) {
  const seed = 20261212;
  const sizes = [
    { name: "小", groups: 4, members: 16, inputSeed: seed, orderSeed: 20261312 },
    { name: "中", groups: 8, members: 32, inputSeed: 20261213, orderSeed: 20261313 },
    { name: "大", groups: 16, members: 64, inputSeed: 20261214, orderSeed: 20261314 },
  ];
  const length = 10;
  const repetitions = 8;
  const blockOrders = ["ABDC", "BCAD", "CDBA", "DACB"];
  const counts = [];
  const prefixesByScale = {};
  const trialOrder = [];
  let clockResolutionMs = null;
  let failure = null;
  let context = { phase: "時計の刻み確認" };

  function shuffler(initialState) {
    let state = initialState;
    return function shuffle(values) {
      for (let index = values.length - 1; index > 0; index--) {
        const candidates = index + 1;
        const limit = Math.floor(0x100000000 / candidates) * candidates;
        do {
          state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        } while (state >= limit);
        const partner = state % candidates;
        [values[index], values[partner]] = [values[partner], values[index]];
      }
      return values;
    };
  }

  function requireEqual(actual, expected, label) {
    if (actual !== expected) {
      throw new Error(`${label}（実際 ${actual}、期待 ${expected}）`);
    }
  }

  function buildInputs(size) {
    const base = [];
    for (let group = 0; group < size.groups; group++) {
      const groupBits = group.toString(2).padStart(4, "0");
      for (let member = 0; member < size.members; member++) {
        base.push(groupBits + member.toString(2).padStart(6, "0"));
      }
    }
    shuffler(size.inputSeed)(base);

    const contiguous = [];
    const cyclic = [];
    for (const value of base) {
      for (let repeat = 0; repeat < repetitions; repeat++) {
        contiguous.push(value);
      }
    }
    for (let repeat = 0; repeat < repetitions; repeat++) {
      for (const value of base) {
        cyclic.push(value);
      }
    }
    return [contiguous, cyclic];
  }

  function verifyInput(input, size) {
    const distinct = size.groups * size.members;
    requireEqual(input.length, distinct * repetitions, "入力件数");
    const frequencies = new Map();
    for (const value of input) {
      requireEqual(value.length, length, "文字列長");
      requireEqual(/[^01]/.test(value), false, "文字種");
      requireEqual(parseInt(value.slice(0, 4), 2) < size.groups, true, "グループ番号の範囲");
      requireEqual(parseInt(value.slice(4), 2) < size.members, true, "グループ内番号の範囲");
      frequencies.set(value, (frequencies.get(value) ?? 0) + 1);
    }
    requireEqual(frequencies.size, distinct, "文字列の種類数");
    for (const [value, frequency] of frequencies) {
      requireEqual(frequency, repetitions, `${value} の出現回数`);
    }
    return frequencies;
  }

  function verifyStats(stats, expectedDepths, lookups, peak, width, distinct) {
    requireEqual(stats.createdByDepth.length, length + 1, "深さ別配列の長さ");
    let total = 0;
    for (let depth = 0; depth <= length; depth++) {
      requireEqual(stats.createdByDepth[depth], expectedDepths[depth], `深さ ${depth} の生成数`);
      total += stats.createdByDepth[depth];
    }
    requireEqual(stats.totalCreated, total, "総生成数");
    requireEqual(stats.lookups, lookups, "検索回数");
    requireEqual(stats.misses, total, "検索ミス回数");
    requireEqual(stats.peakRetainedNodes, peak, "最大保持ノード数");
    requireEqual(peak >= 1 && peak <= 1 + Math.min(width, distinct) * length,
      true, "最大保持ノード数の範囲");
    requireEqual(peak <= 10241, true, "最大保持ノード数の上限");
  }

  try {
    let previous = performance.now();
    for (let read = 1; read < 1024; read++) {
      const current = performance.now();
      const difference = current - previous;
      if (difference > 0 && (clockResolutionMs === null || difference < clockResolutionMs)) {
        clockResolutionMs = difference;
      }
      previous = current;
    }

    for (const size of sizes) {
      const sizeContext = { scale: size.name, inputSeed: size.inputSeed, orderSeed: size.orderSeed };
      const placements = ["連続配置", "巡回配置"];
      context = { ...sizeContext, phase: "入力生成" };
      const inputs = buildInputs(size);
      context = { ...sizeContext, phase: "入力確認", placement: placements[0] };
      const contiguousCounts = verifyInput(inputs[0], size);
      context = { ...sizeContext, phase: "入力確認", placement: placements[1] };
      const cyclicCounts = verifyInput(inputs[1], size);
      for (const [value, frequency] of contiguousCounts) {
        requireEqual(cyclicCounts.get(value), frequency, `${value} の配置間の出現回数`);
      }

      const inputLength = inputs[0].length;
      const distinct = contiguousCounts.size;
      const lookups = inputLength * length;
      const widths = [];
      for (let width = 1; width <= inputLength; width *= 2) {
        widths.push(width);
      }
      const shuffleOrder = shuffler(size.orderSeed);
      shuffleOrder(widths);

      for (const width of widths) {
        const widthContext = { ...sizeContext, width };
        const order = {
          ...widthContext,
          warmupBlocks: shuffleOrder([...blockOrders]),
          measuredBlocks: shuffleOrder([...blockOrders, ...blockOrders, ...blockOrders]),
          completedWarmupRuns: 0,
          completedMeasuredRuns: 0,
        };
        trialOrder.push(order);

        let firstSharedDepths;
        for (let index = 0; index < inputs.length; index++) {
          const input = inputs[index];
          const placement = placements[index];
          const countContext = { ...widthContext, placement, phase: "計数・検算" };
          context = { ...countContext, algorithm: "接頭辞の参照実装" };
          const reference = referencePrefixCounts(input, width);
          const segmentedDepths = Array(length + 1).fill(0);
          const sharedDepths = Array(length + 1).fill(0);
          const recreatedDepths = Array(length + 1).fill(0);
          for (const [prefix, intervals] of reference.intervalsByPrefix) {
            const depth = prefix.length;
            requireEqual(depth >= 1 && depth <= length, true, "接頭辞の長さ");
            requireEqual(Number.isInteger(intervals) && intervals >= 1 &&
              intervals <= inputLength / width, true, `${prefix} の出現区間数の範囲`);
            segmentedDepths[depth] += intervals;
            sharedDepths[depth]++;
            recreatedDepths[depth] += intervals - 1;
          }
          const referenceRecreated = recreatedDepths.reduce((sum, value) => sum + value, 0);
          requireEqual(reference.totalRecreated, referenceRecreated, "参照の総再作成数");
          for (let depth = 0; depth <= length; depth++) {
            requireEqual(reference.createdByDepth[depth], segmentedDepths[depth], `深さ ${depth} の出現区間数の和`);
            requireEqual(reference.sharedCreatedByDepth[depth], sharedDepths[depth], `深さ ${depth} の接頭辞の種類数`);
            requireEqual(reference.recreatedByDepth[depth], recreatedDepths[depth], `深さ ${depth} の出現区間数−1の和`);
          }

          context = { ...countContext, algorithm: "全体共有" };
          const shared = buildSharedTrie(input, true);
          const sharedPeak = 1 + sharedDepths.reduce((sum, value) => sum + value, 0);
          verifyStats(shared, sharedDepths, lookups, sharedPeak, inputLength, distinct);
          if (index === 0) {
            firstSharedDepths = shared.createdByDepth;
          } else {
            for (let depth = 0; depth <= length; depth++) {
              requireEqual(shared.createdByDepth[depth], firstSharedDepths[depth], `深さ ${depth} の配置間の全体生成数`);
            }
          }

          context = { ...countContext, algorithm: "区間共有" };
          const segmented = buildSegmentedTrie(input, width, true);
          verifyStats(segmented, segmentedDepths, lookups, reference.peakRetainedNodes, width, distinct);
          if (width === 1) requireEqual(segmented.peakRetainedNodes, 1 + length, "幅1での最大保持ノード数");
          if (width === inputLength) requireEqual(segmented.peakRetainedNodes, sharedPeak, "全件幅での最大保持ノード数");
          requireEqual(segmented.totalCreated, reference.totalCreated, "参照との総生成数");
          requireEqual(segmented.lookups, reference.lookups, "参照との検索回数");
          requireEqual(segmented.misses, reference.misses, "参照との検索ミス回数");

          const recreatedByDepth = Array(length + 1).fill(0);
          for (let depth = 1; depth <= length; depth++) {
            const created = segmented.createdByDepth[depth];
            const sharedCreated = shared.createdByDepth[depth];
            const recreated = created - sharedCreated;
            requireEqual(recreated, recreatedDepths[depth], `深さ ${depth} の再作成数`);
            if (width === 1) requireEqual(created, inputLength, `幅1での深さ ${depth} の生成数`);
            if (width === inputLength) requireEqual(created, sharedCreated, `全件幅での深さ ${depth} の生成数`);
            recreatedByDepth[depth] = recreated;
          }
          const totalRecreated = segmented.totalCreated - shared.totalCreated;
          requireEqual(totalRecreated, referenceRecreated, "総再作成数");
          requireEqual(totalRecreated, recreatedByDepth.reduce((sum, value) => sum + value, 0), "深さ別再作成数の和");
          const prefixes = prefixesByScale[size.name] ??= [...reference.intervalsByPrefix.keys()].sort();
          // Each comma-separated value corresponds to the prefix at the same index for this scale.
          const intervalCountsCsv = prefixes.map(prefix => {
            const intervals = reference.intervalsByPrefix.get(prefix);
            requireEqual(intervals !== undefined, true, `${prefix} の出現区間数の有無`);
            return intervals;
          }).join(",");
          counts.push({
            ...widthContext,
            placement,
            segmented: { ...segmented, recreatedByDepth, totalRecreated },
            shared: { ...shared, recreatedByDepth: Array(length + 1).fill(0), totalRecreated: 0 },
            intervalCountsCsv,
          });
        }

        const [contiguous, cyclic] = inputs;
        const conditions = {
          A: { placement: placements[0], algorithm: "区間共有", build: () => buildSegmentedTrie(contiguous, width, false) },
          B: { placement: placements[1], algorithm: "区間共有", build: () => buildSegmentedTrie(cyclic, width, false) },
          C: { placement: placements[0], algorithm: "全体共有", build: () => buildSharedTrie(contiguous, false) },
          D: { placement: placements[1], algorithm: "全体共有", build: () => buildSharedTrie(cyclic, false) },
        };

        for (const [phase, blocks, timed] of [
          ["ウォームアップ", order.warmupBlocks, false],
          ["時間計測", order.measuredBlocks, true],
        ]) {
          for (const [blockIndex, blockOrder] of blocks.entries()) {
            const trial = blockIndex + 1;
            for (const [position, id] of [...blockOrder].entries()) {
              const { placement, algorithm, build } = conditions[id];
              context = { ...widthContext, phase, placement, algorithm, trial, blockOrder, position: position + 1 };
              if (timed) {
                measure(`${size.name}/幅=${width}/${placement}`, algorithm, trial, build);
                order.completedMeasuredRuns++;
              } else {
                build();
                order.completedWarmupRuns++;
              }
            }
          }
        }
      }
    }
  } catch (error) {
    failure = { ...context, message: error instanceof Error ? error.message : String(error) };
  }

  return { checksPassed: failure === null, seed, clockResolutionMs, counts, prefixesByScale, trialOrder, failure };
}
