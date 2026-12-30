export interface SeedTimelineEvent {
  kind: "guess_wrong" | "hint_q" | "hint_a" | "solved";
  actorHandle: string;
  body: string;
  elapsedMs: number;
}

export interface SeedRiddle {
  riddleId: string;
  prompt: string;
  canonicalAnswer: string;
  acceptedAliases: string[];
  authorHandle: string;
  seedSolvers: number;
  seedVisitors: number;
  seedTimeline: SeedTimelineEvent[];
}

export const SEED_RIDDLES: SeedRiddle[] = [
  {
    riddleId: "seed-1",
    prompt:
      "I follow you in noon's pale glare and vanish when the lamps go dim. Though shaped like you from heel to hair, I hold no breath, no pulse, no limb.",
    canonicalAnswer: "shadow",
    acceptedAliases: ["your shadow", "a shadow", "silhouette"],
    authorHandle: "The Archivist",
    seedSolvers: 14,
    seedVisitors: 18,
    seedTimeline: [
      { kind: "guess_wrong", actorHandle: "Echo #01", body: "reflection", elapsedMs: 7200 },
      { kind: "guess_wrong", actorHandle: "Echo #02", body: "ghost", elapsedMs: 9100 },
      { kind: "guess_wrong", actorHandle: "Echo #03", body: "mirror", elapsedMs: 10800 },
      { kind: "guess_wrong", actorHandle: "Echo #04", body: "smoke", elapsedMs: 12400 },
      { kind: "hint_q", actorHandle: "Echo #02", body: "Does it fade completely once the lamps go out?", elapsedMs: 24500 },
      { kind: "hint_a", actorHandle: "Oracle", body: "Yes—it depends on brightness, yet holds no light of its own.", elapsedMs: 24500 },
      { kind: "guess_wrong", actorHandle: "Echo #05", body: "darkness", elapsedMs: 26300 },
      { kind: "solved", actorHandle: "Echo #01", body: "cracked the riddle in 2 attempts.", elapsedMs: 31200 },
      { kind: "solved", actorHandle: "Echo #02", body: "cracked the riddle in 3 attempts.", elapsedMs: 34800 },
      { kind: "solved", actorHandle: "Echo #03", body: "cracked the riddle in 2 attempts.", elapsedMs: 36900 },
      { kind: "solved", actorHandle: "Echo #04", body: "cracked the riddle in 4 attempts.", elapsedMs: 39400 },
      { kind: "solved", actorHandle: "Echo #06", body: "cracked the riddle in 5 attempts.", elapsedMs: 53600 },
    ],
  },
  {
    riddleId: "seed-2",
    prompt:
      "I wear no ink yet carry faces; I reverse the hand you raise. Strike me once and all my graces split into a hundred ways.",
    canonicalAnswer: "mirror",
    acceptedAliases: ["looking glass", "glass mirror", "a mirror"],
    authorHandle: "The Archivist",
    seedSolvers: 10,
    seedVisitors: 15,
    seedTimeline: [
      { kind: "guess_wrong", actorHandle: "Echo #01", body: "painting", elapsedMs: 10200 },
      { kind: "guess_wrong", actorHandle: "Echo #02", body: "window", elapsedMs: 12600 },
      { kind: "guess_wrong", actorHandle: "Echo #03", body: "photograph", elapsedMs: 14900 },
      { kind: "guess_wrong", actorHandle: "Echo #04", body: "portrait", elapsedMs: 16800 },
      { kind: "hint_q", actorHandle: "Echo #02", body: "Is it water or something framed?", elapsedMs: 33400 },
      { kind: "hint_a", actorHandle: "Oracle", body: "Think of a rigid frame whose twin turns left into right.", elapsedMs: 33400 },
      { kind: "guess_wrong", actorHandle: "Echo #05", body: "lake", elapsedMs: 35800 },
      { kind: "guess_wrong", actorHandle: "Echo #06", body: "prism", elapsedMs: 38200 },
      { kind: "solved", actorHandle: "Echo #01", body: "cracked the riddle in 2 attempts.", elapsedMs: 51400 },
      { kind: "solved", actorHandle: "Echo #03", body: "cracked the riddle in 3 attempts.", elapsedMs: 55700 },
      { kind: "solved", actorHandle: "Echo #04", body: "cracked the riddle in 3 attempts.", elapsedMs: 59800 },
      { kind: "solved", actorHandle: "Echo #07", body: "cracked the riddle in 4 attempts.", elapsedMs: 65100 },
    ],
  },
  {
    riddleId: "seed-3",
    prompt:
      "I have no mouth, yet answer clearly when you call inside the stone. Speak to me and I speak nearly what you gave—then fade alone.",
    canonicalAnswer: "echo",
    acceptedAliases: ["an echo", "echoes"],
    authorHandle: "The Archivist",
    seedSolvers: 7,
    seedVisitors: 14,
    seedTimeline: [
      { kind: "guess_wrong", actorHandle: "Echo #01", body: "wind", elapsedMs: 12100 },
      { kind: "guess_wrong", actorHandle: "Echo #02", body: "bell", elapsedMs: 14800 },
      { kind: "guess_wrong", actorHandle: "Echo #03", body: "thunder", elapsedMs: 17500 },
      { kind: "guess_wrong", actorHandle: "Echo #04", body: "whisper", elapsedMs: 19600 },
      { kind: "hint_q", actorHandle: "Echo #03", body: "Where would I hear it best?", elapsedMs: 38900 },
      { kind: "hint_a", actorHandle: "Oracle", body: "Stone corridors and deep canyons keep it lingering a heartbeat behind you.", elapsedMs: 38900 },
      { kind: "guess_wrong", actorHandle: "Echo #05", body: "chime", elapsedMs: 42100 },
      { kind: "solved", actorHandle: "Echo #01", body: "cracked the riddle in 3 attempts.", elapsedMs: 62500 },
      { kind: "solved", actorHandle: "Echo #02", body: "cracked the riddle in 2 attempts.", elapsedMs: 66900 },
      { kind: "solved", actorHandle: "Echo #04", body: "cracked the riddle in 4 attempts.", elapsedMs: 73400 },
      { kind: "solved", actorHandle: "Echo #06", body: "cracked the riddle in 5 attempts.", elapsedMs: 81200 },
    ],
  },
  {
    riddleId: "seed-4",
    prompt:
      "The more of me you gather close, the less your open eyes can keep. I lay my grey across the road and hush the harbors into sleep.",
    canonicalAnswer: "fog",
    acceptedAliases: ["mist", "darkness", "haze", "smoke"],
    authorHandle: "The Archivist",
    seedSolvers: 5,
    seedVisitors: 13,
    seedTimeline: [
      { kind: "guess_wrong", actorHandle: "Echo #01", body: "night", elapsedMs: 14400 },
      { kind: "guess_wrong", actorHandle: "Echo #02", body: "rain", elapsedMs: 17200 },
      { kind: "guess_wrong", actorHandle: "Echo #03", body: "cloud", elapsedMs: 20100 },
      { kind: "guess_wrong", actorHandle: "Echo #04", body: "ash", elapsedMs: 22900 },
      { kind: "hint_q", actorHandle: "Echo #01", body: "Is it liquid or solid?", elapsedMs: 45800 },
      { kind: "hint_a", actorHandle: "Oracle", body: "Neither stone nor drop—it drifts low over harbors and swallows distance.", elapsedMs: 45800 },
      { kind: "guess_wrong", actorHandle: "Echo #05", body: "frost", elapsedMs: 49300 },
      { kind: "guess_wrong", actorHandle: "Echo #06", body: "steam", elapsedMs: 52600 },
      { kind: "solved", actorHandle: "Echo #02", body: "cracked the riddle in 3 attempts.", elapsedMs: 74500 },
      { kind: "solved", actorHandle: "Echo #03", body: "cracked the riddle in 4 attempts.", elapsedMs: 81900 },
      { kind: "solved", actorHandle: "Echo #05", body: "cracked the riddle in 5 attempts.", elapsedMs: 93800 },
    ],
  },
  {
    riddleId: "seed-5",
    prompt:
      "I keep a ledger carved in ash, counting steps that turn to dust. You only notice I have passed when iron wakes and turns to rust.",
    canonicalAnswer: "time",
    acceptedAliases: ["the clock", "age", "years"],
    authorHandle: "The Archivist",
    seedSolvers: 3,
    seedVisitors: 12,
    seedTimeline: [
      { kind: "guess_wrong", actorHandle: "Echo #01", body: "weather", elapsedMs: 16800 },
      { kind: "guess_wrong", actorHandle: "Echo #02", body: "winter", elapsedMs: 20400 },
      { kind: "guess_wrong", actorHandle: "Echo #03", body: "water", elapsedMs: 24200 },
      { kind: "guess_wrong", actorHandle: "Echo #04", body: "salt", elapsedMs: 27100 },
      { kind: "hint_q", actorHandle: "Echo #02", body: "Can you touch whatever turns the iron?", elapsedMs: 52400 },
      { kind: "hint_a", actorHandle: "Oracle", body: "No hand holds it, yet every calendar bends beneath its march.", elapsedMs: 52400 },
      { kind: "guess_wrong", actorHandle: "Echo #05", body: "acid", elapsedMs: 57100 },
      { kind: "guess_wrong", actorHandle: "Echo #06", body: "wind", elapsedMs: 61500 },
      { kind: "solved", actorHandle: "Echo #01", body: "cracked the riddle in 4 attempts.", elapsedMs: 88200 },
      { kind: "solved", actorHandle: "Echo #04", body: "cracked the riddle in 6 attempts.", elapsedMs: 99400 },
      { kind: "solved", actorHandle: "Echo #06", body: "cracked the riddle in 5 attempts.", elapsedMs: 114600 },
    ],
  },
  {
    riddleId: "seed-6",
    prompt:
      "Break me and you never mend me; keep me and I leave no sound. Say my name and watch me end me, gone before the syllable is found.",
    canonicalAnswer: "silence",
    acceptedAliases: ["quiet", "stillness", "hush"],
    authorHandle: "The Archivist",
    seedSolvers: 1,
    seedVisitors: 11,
    seedTimeline: [
      { kind: "guess_wrong", actorHandle: "Echo #01", body: "promise", elapsedMs: 18500 },
      { kind: "guess_wrong", actorHandle: "Echo #02", body: "secret", elapsedMs: 22900 },
      { kind: "guess_wrong", actorHandle: "Echo #03", body: "glass", elapsedMs: 26800 },
      { kind: "guess_wrong", actorHandle: "Echo #04", body: "trust", elapsedMs: 30400 },
      { kind: "hint_q", actorHandle: "Echo #01", body: "What breaks just by speaking aloud?", elapsedMs: 61200 },
      { kind: "hint_a", actorHandle: "Oracle", body: "Every syllable shatters it; only holding your tongue keeps it whole.", elapsedMs: 61200 },
      { kind: "guess_wrong", actorHandle: "Echo #05", body: "breath", elapsedMs: 66800 },
      { kind: "guess_wrong", actorHandle: "Echo #06", body: "sleep", elapsedMs: 72100 },
      { kind: "solved", actorHandle: "Echo #03", body: "cracked the riddle in 5 attempts.", elapsedMs: 112400 },
      { kind: "solved", actorHandle: "Echo #05", body: "cracked the riddle in 7 attempts.", elapsedMs: 128900 },
      { kind: "solved", actorHandle: "Echo #07", body: "cracked the riddle in 6 attempts.", elapsedMs: 141300 },
    ],
  },
];
