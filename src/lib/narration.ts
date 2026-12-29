/**
 * Narration engine using Web Speech API (speechSynthesis).
 *
 * Handles sentence-level chunking, index tracking for reliable resume,
 * async voice loading on iOS, and playback controls.
 *
 * FAT-43 audio hardening: errors, watchdog, voice-loading timeouts, and
 * cancel-then-speak races surface as visible problems instead of silent
 * "playing" state.
 */

export interface NarrationSentence {
  /** Trimmed sentence text, as spoken and rendered in the transcript. */
  text: string
  /** Offset of the first sentence character in the full text. */
  startChar: number
  /** Offset just past the last sentence character in the full text. */
  endChar: number
}

export interface NarrationState {
  isPlaying: boolean
  isPaused: boolean
  currentSentenceIndex: number
  currentUtterance: SpeechSynthesisUtterance | null
  sentences: NarrationSentence[]
  fullText: string
}

export interface VoiceOption {
  voice: SpeechSynthesisVoice
  name: string
  lang: string
}

/**
 * Pre-recorded narration for one track (FAT-227): one file per sentence, in
 * splitIntoSentences() order, played on a shared <audio> element. Built by
 * src/lib/narratorAudio.ts; kept as a plain type here so this file stays
 * importable by the build scripts.
 */
export interface NarrationAudio {
  urls: string[]
  /** Lock-screen title (stop name) and album (tour name). */
  title: string
  album: string
  element: HTMLAudioElement
}

/**
 * Map the walker's speed choice to playbackRate. The recordings are already
 * paced like the tuned default (0.85), so the default plays at 1x and the
 * other choices keep the same relative change.
 */
export function audioPlaybackRate(rate: number): number {
  return rate / DEFAULT_NARRATION_CONFIG.rate
}

/** The engine currently driving the shared narrator <audio> element. */
let audioOwner: object | null = null

function speechAvailable(): boolean {
  return typeof speechSynthesis !== 'undefined'
}

/** A user-visible narration failure the UI renders with a retry action. */
export interface NarrationProblem {
  kind: 'speech-error' | 'no-start' | 'no-voices'
  message: string
}

/**
 * Timing constants for the audio-failure paths (FAT-43) and delivery (FAT-49).
 *
 * - watchdogMs: if `onstart` has not fired this long after speak(), the
 *   utterance is not audible; report, cancel, and retry once.
 * - cancelSpeakDelayMs: Chrome drops a speak() issued right after cancel();
 *   delay the next speak by this much.
 * - voicesTimeoutMs: getVoices() must never hang waiting for voiceschanged.
 * - maxSpeakChunkLength: Chrome/Android stops utterances around 15 s, so
 *   long sentences are split for speaking only.
 * - audioWatchdogMs: a pre-recorded sentence (FAT-227) that has not started
 *   playing this long after play() (slow or dropped network) falls back to
 *   Web Speech for the rest of the stop.
 * - sentencePauseMs: base spoken pause between sentences (FAT-49, FAT-221
 *   lengthened it and adds DRAMATIC_PAUSES on top) — the next
 *   speak() call is delayed by this much so the read breathes instead of
 *   machine-gunning sentences back to back.
 */
export const NARRATION_TIMING = {
  watchdogMs: 3000,
  cancelSpeakDelayMs: 60,
  voicesTimeoutMs: 1500,
  maxSpeakChunkLength: 180,
  sentencePauseMs: 450,
  audioWatchdogMs: 8000,
} as const

/**
 * Extra silence (ms) layered on the base sentence pause (FAT-221). Ghost
 * stories land on their beats: a trailing ellipsis or dash is suspense, a
 * question wants a moment to sink in, and a short sentence after a long
 * build-up is usually the reveal, so the walker gets a held breath first.
 */
export const DRAMATIC_PAUSES = {
  suspenseMs: 500,
  questionMs: 300,
  beforeRevealMs: 350,
  /** A sentence this short (characters) counts as a reveal beat. */
  revealMaxLength: 40,
} as const

/** Default narration configuration (FAT-49 delivery + FAT-43 plumbing). */
export const DEFAULT_NARRATION_CONFIG: {
  rate: number
  pitch: number
  volume: number
  lang: string
  sentencePauseMs: number
} = {
  rate: 0.85,
  pitch: 0.95,
  volume: 1,
  lang: 'en-US',
  sentencePauseMs: NARRATION_TIMING.sentencePauseMs,
}

/**
 * Abbreviations whose period is part of a name ("St. Louis", "No. 1",
 * "James Gallier Jr."), so it does not end a sentence.
 */
const NAME_ABBREVIATIONS = new Set([
  'St',
  'Sr',
  'Jr',
  'No',
  'Mr',
  'Mrs',
  'Ms',
  'Dr',
  'Mt',
  'Ft',
  'Capt',
])

/**
 * Closing characters that may sit between a terminator and the whitespace
 * after it (closing quotes, brackets, commas: "the past.'" / "Jr.,").
 */
const CLOSERS = new Set([',', "'", '"', ')', '’', '”'])

/** Characters a long sentence may be split at for speaking only. */
const SPEAK_SPLIT_CHARS = new Set([',', ';', ':', '—', '–'])

function isTerminal(ch: string): boolean {
  return ch === '.' || ch === '!' || ch === '?'
}

/** True when the period at `periodIndex` belongs to a name abbreviation. */
function isNameAbbreviation(text: string, periodIndex: number): boolean {
  let j = periodIndex
  while (j > 0 && /[A-Za-z]/.test(text[j - 1])) j--
  return j < periodIndex && NAME_ABBREVIATIONS.has(text.slice(j, periodIndex))
}

/**
 * Split text into sentences for granular playback control.
 *
 * A sentence ends at a run of `.!?` followed by whitespace or the end of the
 * text, with optional closing characters (a quote, comma, or bracket) in
 * between — so `"past.'"` and `"Jr.,"` are kept whole. A period that is part
 * of a name abbreviation ("St. Louis Cemetery No. 1") does not end a
 * sentence. Every non-whitespace character is preserved: joining the
 * returned sentences with single spaces reproduces the input, and
 * startChar/endChar delimit each sentence in the original text.
 */
export function splitIntoSentences(text: string): NarrationSentence[] {
  const sentences: NarrationSentence[] = []
  let start = 0

  const push = (endExclusive: number) => {
    const raw = text.slice(start, endExclusive)
    const trimmed = raw.trim()
    if (trimmed.length === 0) return
    const lead = raw.length - raw.trimStart().length
    const startChar = start + lead
    sentences.push({
      text: trimmed,
      startChar,
      endChar: startChar + trimmed.length,
    })
  }

  for (let i = 0; i < text.length; i++) {
    if (!isTerminal(text[i])) continue

    // A period that is part of a name abbreviation never ends a sentence.
    if (text[i] === '.' && isNameAbbreviation(text, i)) continue

    // Absorb a run of terminal punctuation ("?!", "...").
    let end = i
    while (end + 1 < text.length && isTerminal(text[end + 1])) end++

    // Extend the boundary over closing characters until whitespace or the
    // end of the text; a terminator that runs into more text ("1.5", "U.S.")
    // is not a boundary.
    let k = end + 1
    while (k < text.length && CLOSERS.has(text[k])) k++
    if (k < text.length && !/\s/.test(text[k])) continue
    const boundary = k - 1

    push(boundary + 1)
    start = boundary + 1
    i = boundary
  }

  // Trailing text without a terminator is the final sentence.
  push(text.length)
  return sentences
}

/**
 * Silence to leave after `current` before speaking `next` (FAT-221).
 *
 * Pure. `basePauseMs` is the configured sentence pause; 0 disables all
 * pauses (tests and the walkthrough use that). Extras stack: a suspenseful
 * question before a one-line reveal gets every beat.
 */
export function pauseBetween(
  current: string,
  next: string | undefined,
  basePauseMs: number,
): number {
  if (basePauseMs <= 0) return 0
  let pause = basePauseMs
  const end = current.trimEnd().replace(/["'”’)\]]+$/, '')
  if (/(\.\.\.|…|—|–)$/.test(end)) pause += DRAMATIC_PAUSES.suspenseMs
  else if (end.endsWith('?')) pause += DRAMATIC_PAUSES.questionMs
  if (next !== undefined && next.trim().length <= DRAMATIC_PAUSES.revealMaxLength) {
    pause += DRAMATIC_PAUSES.beforeRevealMs
  }
  return pause
}

/**
 * Split a sentence into speakable chunks for speech only (FAT-43).
 *
 * Chrome/Android stops utterances longer than ~15 s, so sentences over
 * `maxLength` characters are cut at commas, semicolons, colons, or dashes.
 * This never touches the transcript: `splitIntoSentences` indices and their
 * startChar/endChar mapping stay intact. Joining the chunks with single
 * spaces reproduces the sentence text modulo whitespace at the cut points.
 */
export function splitForSpeaking(
  text: string,
  maxLength: number = NARRATION_TIMING.maxSpeakChunkLength,
): string[] {
  if (text.length <= maxLength) return [text]
  const chunks: string[] = []
  let rest = text
  while (rest.length > maxLength) {
    // Prefer the last split character inside the window; fall back to a hard
    // cut so every iteration makes progress.
    let cut = maxLength
    for (let i = maxLength - 1; i > 0; i--) {
      if (SPEAK_SPLIT_CHARS.has(rest[i])) {
        cut = i + 1
        break
      }
    }
    const chunk = rest.slice(0, cut).trim()
    if (chunk.length > 0) chunks.push(chunk)
    rest = rest.slice(cut)
  }
  if (rest.trim().length > 0) chunks.push(rest.trim())
  return chunks.length > 0 ? chunks : [text.trim()]
}

/**
 * Create a SpeechSynthesisUtterance for a text chunk.
 */
export function createUtterance(
  text: string,
  config: typeof DEFAULT_NARRATION_CONFIG,
  voice: SpeechSynthesisVoice | null,
): SpeechSynthesisUtterance {
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.rate = config.rate
  utterance.pitch = config.pitch
  utterance.volume = config.volume
  utterance.lang = config.lang
  if (voice) {
    utterance.voice = voice
  }
  return utterance
}

/**
 * Get available voices, handling async loading on iOS.
 *
 * Never hangs and never rejects: if `voiceschanged` never fires (Android
 * Chrome, zero-voice devices) it resolves after `timeoutMs` with whatever
 * voices exist — possibly none. Callers must not block playback on the
 * result.
 */
export function getVoices(
  timeoutMs: number = NARRATION_TIMING.voicesTimeoutMs,
): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    const voices = speechSynthesis.getVoices()
    if (voices.length > 0) {
      resolve(voices)
      return
    }
    let settled = false
    const finish = (result: SpeechSynthesisVoice[]) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      speechSynthesis.onvoiceschanged = null
      resolve(result)
    }
    const timer = setTimeout(() => {
      // Poll once more on timeout, then settle with what exists.
      finish(speechSynthesis.getVoices())
    }, timeoutMs)
    speechSynthesis.onvoiceschanged = () => {
      finish(speechSynthesis.getVoices())
    }
  })
}

/**
 * Voice selection (FAT-49).
 *
 * Device TTS voices vary wildly in quality: iOS ships robotic "compact"
 * voices while the Premium/Enhanced/Siri ones sound natural, Android exposes
 * network Google voices, desktop engines expose Natural/Neural voices. The
 * ranking below is a single pure scoring function so the unit tests can pin
 * the exact behavior with fixture voice lists per platform.
 */

/** Name fragments that mark high-quality, natural voices. */
const PREMIUM_VOICE_MARKERS = ['premium', 'enhanced', 'neural', 'natural', 'siri']

/** Apple voices that sound decent even in their compact tier. */
const PREFERRED_APPLE_NAMES = ['samantha', 'ava', 'allison', 'evan']

/** A compact/default voice: Apple's fallback quality tier. */
const COMPACT_MARKERS = ['compact', '(default)']

/**
 * Rank one voice for the tour language (higher is better).
 *
 * Order of preference: exact language match » primary-subtag match, then
 * premium markers (Premium/Enhanced/Neural/Natural/Siri) » Google network
 * voices » known Apple names » anything else. Compact/default voices are
 * always penalized so they only win when nothing better exists.
 */
export function voiceRank(
  voice: SpeechSynthesisVoice,
  tourLang: string = DEFAULT_NARRATION_CONFIG.lang,
): number {
  const lang = voice.lang.toLowerCase().replace('_', '-')
  const tour = tourLang.toLowerCase().replace('_', '-')
  const name = voice.name.toLowerCase()

  let score = 0
  if (lang === tour) {
    score += 400
  } else if (lang.split('-')[0] === tour.split('-')[0]) {
    score += 200
  }
  if (PREMIUM_VOICE_MARKERS.some((marker) => name.includes(marker))) score += 50
  if (name.startsWith('google')) score += 30
  if (PREFERRED_APPLE_NAMES.some((preferred) => name.startsWith(preferred))) score += 20
  if (COMPACT_MARKERS.some((marker) => name.includes(marker))) score -= 10
  return score
}

/**
 * Pick the best available voice for the tour language.
 *
 * Pure: never reads speechSynthesis; takes the loaded voice list. Ties break
 * by name so the choice is deterministic on a given device. Falls back to
 * the best-scoring voice of any language when the tour language is missing.
 */
export function pickBestVoice(
  voices: SpeechSynthesisVoice[],
  tourLang: string = DEFAULT_NARRATION_CONFIG.lang,
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null
  const tourPrefix = tourLang.toLowerCase().replace('_', '-').split('-')[0]
  const inTourLanguage = voices.filter(
    (v) => v.lang.toLowerCase().replace('_', '-').split('-')[0] === tourPrefix,
  )
  const pool = inTourLanguage.length > 0 ? inTourLanguage : voices
  return [...pool].sort(
    (a, b) =>
      voiceRank(b, tourLang) - voiceRank(a, tourLang) || a.name.localeCompare(b.name),
  )[0]
}

/** Saved-voice localStorage key (FAT-49). */
export const VOICE_PREFERENCE_KEY = 'haunted-walk.voiceURI'

/** Speed localStorage key (FAT-49). */
export const SPEECH_RATE_KEY = 'haunted-walk.speechRate'

/** Narration speed choices: slower reads less robotic (FAT-49). */
export const SPEED_OPTIONS = [0.75, 0.85, 1.0, 1.1] as const

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage unavailable (private mode); the choice just does not persist.
  }
}

/** Load the persisted narration speed, falling back to the tuned default. */
export function loadSpeechRate(): number {
  const raw = storageGet(SPEECH_RATE_KEY)
  if (raw === null) return DEFAULT_NARRATION_CONFIG.rate
  const rate = Number(raw)
  if (!Number.isFinite(rate) || rate <= 0 || rate > 2)
    return DEFAULT_NARRATION_CONFIG.rate
  return rate
}

/** Persist the narration speed. */
export function saveSpeechRate(rate: number): void {
  if (!Number.isFinite(rate) || rate <= 0 || rate > 2) return
  storageSet(SPEECH_RATE_KEY, String(rate))
}

/** Load the persisted voice preference (a voiceURI), if any. */
export function loadVoicePreference(): string | null {
  const raw = storageGet(VOICE_PREFERENCE_KEY)
  return raw && raw.length > 0 ? raw : null
}

/** Persist the voice preference by voiceURI. */
export function saveVoicePreference(voiceURI: string): void {
  if (!voiceURI) return
  storageSet(VOICE_PREFERENCE_KEY, voiceURI)
}

/** Plain-language message for a speechSynthesis error code. */
export function describeSpeechError(error: string): string {
  switch (error) {
    case 'not-allowed':
      return 'Speech was blocked by the browser or the phone. Check that silent mode is off and audio is allowed for this site.'
    case 'audio-busy':
      return 'The audio channel was busy. Stop other audio and tap Retry.'
    case 'audio-could-not-be-fetched':
      return 'The speech engine could not fetch the audio it needed.'
    case 'synthesis-failed':
    case 'synthesis-unavailable':
      return "The phone's speech engine failed. Tap Retry; if it keeps failing, restart the browser."
    case 'voice-unavailable':
      return 'The chosen speech voice is unavailable on this device.'
    case 'language-unavailable':
      return 'No English speech voice is available on this device.'
    case 'network':
      return 'The speech voice needs a network download that failed.'
    case 'interrupted':
    case 'canceled':
      return 'Speech was interrupted.'
    default:
      return `Speech error: ${error}`
  }
}

/** What the "Test audio" button on the start screen reports back. */
export interface AudioCheckResult {
  voiceCount: number
  voiceName: string | null
  started: boolean
  ended: boolean
  error: string | null
}

/** Human-readable one-liner for the audio check result. */
export function formatAudioCheck(result: AudioCheckResult): string {
  const voice = result.voiceName ? `"${result.voiceName}"` : 'none'
  let status: string
  if (result.error) {
    status = `failed: ${result.error}`
  } else if (result.ended && result.started) {
    status = 'played start to finish — narration should work'
  } else if (result.ended) {
    status = 'ended without a start event — narration may not be audible'
  } else if (result.started) {
    status = 'still speaking…'
  } else {
    status = 'did not start'
  }
  return `Voices installed: ${result.voiceCount}. Voice: ${voice}. ${status}`
}

/**
 * Speak a fixed check phrase and report what happened. Must be called from a
 * user gesture (the Test audio button tap).
 *
 * Accepts the voice the walker picked in the start-screen picker (FAT-49);
 * falls back to the ranked best voice. Speaks at the persisted speed so the
 * check sounds like real narration.
 */
export function runAudioCheck(
  selectedVoice: SpeechSynthesisVoice | null = null,
  timeoutMs: number = 6000,
): Promise<AudioCheckResult> {
  return new Promise((resolve) => {
    const voices = speechSynthesis.getVoices()
    const voice = selectedVoice ?? pickBestVoice(voices)
    const result: AudioCheckResult = {
      voiceCount: voices.length,
      voiceName: voice ? voice.name : null,
      started: false,
      ended: false,
      error: null,
    }
    const utterance = new SpeechSynthesisUtterance(
      'Audio check. If you can hear this, narration will work.',
    )
    utterance.rate = loadSpeechRate()
    utterance.pitch = DEFAULT_NARRATION_CONFIG.pitch
    utterance.volume = 1
    utterance.lang = voice?.lang ?? DEFAULT_NARRATION_CONFIG.lang
    if (voice) utterance.voice = voice

    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      if (!result.error) {
        result.error = 'audio did not start within the timeout'
      }
      speechSynthesis.cancel()
      finish()
    }, timeoutMs)

    utterance.onstart = () => {
      result.started = true
    }
    utterance.onend = () => {
      result.ended = true
      finish()
    }
    utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
      if (event.error !== 'interrupted' && event.error !== 'canceled') {
        result.error = describeSpeechError(event.error)
      }
      finish()
    }
    speechSynthesis.speak(utterance)
  })
}

/**
 * Narration engine class managing playback state.
 */
export class NarrationEngine {
  private state: NarrationState
  private config: typeof DEFAULT_NARRATION_CONFIG
  private voice: SpeechSynthesisVoice | null = null
  private onSentenceChange: ((index: number) => void) | null = null
  private onEnd: (() => void) | null = null
  private onProblem: ((problem: NarrationProblem) => void) | null = null
  private pendingResume = false
  private problem: NarrationProblem | null = null
  // Speech plumbing (FAT-43)
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null
  private speakDelayTimer: ReturnType<typeof setTimeout> | null = null
  // Delivery plumbing (FAT-49)
  private sentencePauseTimer: ReturnType<typeof setTimeout> | null = null
  private needsCancelDelay = false
  private startedCurrent = false
  private erroredCurrent = false
  private watchdogRetried = false
  private generation = 0
  private chunks: string[] = []
  // Pre-recorded narrator (FAT-227); null means Web Speech.
  private audio: NarrationAudio | null = null
  /** Identity for the shared-element owner check (engines share one <audio>). */
  private readonly audioToken = {}

  constructor(
    text: string,
    config: Partial<typeof DEFAULT_NARRATION_CONFIG> = {},
    audio: NarrationAudio | null = null,
  ) {
    this.config = { ...DEFAULT_NARRATION_CONFIG, ...config }
    const sentences = splitIntoSentences(text)
    this.state = {
      isPlaying: false,
      isPaused: false,
      currentSentenceIndex: 0,
      currentUtterance: null,
      sentences,
      fullText: text,
    }
    // Files must line up one-to-one with the transcript sentences.
    if (audio && audio.urls.length === sentences.length && sentences.length > 0) {
      this.audio = audio
    }
  }

  /** True while this engine plays the pre-recorded narrator (FAT-227). */
  usesRecordedAudio(): boolean {
    return this.audio !== null
  }

  /** Initialize the engine (load voices; never blocks playback). */
  async init(): Promise<void> {
    if (!speechAvailable()) return
    const voices = await getVoices()
    // A voice picked on the start screen wins; otherwise the ranked choice.
    const preferred = loadVoicePreference()
    const saved = preferred
      ? (voices.find((v) => v.voiceURI === preferred) ?? null)
      : null
    this.voice = saved ?? pickBestVoice(voices, this.config.lang)
    // With recorded audio, device voices only matter as a fallback.
    if (voices.length === 0 && !this.audio) {
      this.reportProblem({
        kind: 'no-voices',
        message: 'No speech voices are installed on this device.',
      })
    }
  }

  /** Set callback for sentence changes (for transcript highlighting). */
  setOnSentenceChange(callback: (index: number) => void): void {
    this.onSentenceChange = callback
  }

  /** Set callback for narration end. */
  setOnEnd(callback: () => void): void {
    this.onEnd = callback
  }

  /** Set callback for visible narration problems (errors, no audio start). */
  setOnProblem(callback: (problem: NarrationProblem) => void): void {
    this.onProblem = callback
  }

  /** Get current playback state. */
  getState(): Readonly<NarrationState> {
    return this.state
  }

  /** Get the current user-visible narration problem, if any. */
  getProblem(): NarrationProblem | null {
    return this.problem
  }

  /** Clear the current problem without changing playback. */
  clearProblem(): void {
    this.problem = null
  }

  /** Get sentences for transcript rendering. */
  getSentences(): readonly NarrationSentence[] {
    return this.state.sentences
  }

  /** Start or resume narration from current position. */
  play(): void {
    if (this.state.isPlaying && !this.state.isPaused) return

    // If paused, resume from tracked index (don't trust engine's pause state)
    if (this.state.isPaused) {
      this.resume()
      return
    }

    this.state.isPlaying = true
    this.state.isPaused = false
    this.speakCurrentSentence()
  }

  /** Pause narration. */
  pause(): void {
    if (!this.state.isPlaying || this.state.isPaused) return

    this.cancelSpeech()
    this.state.isPaused = true
    this.state.isPlaying = false
    this.updateMediaSessionState()
  }

  /** Resume from tracked sentence index. */
  private resume(): void {
    this.state.isPlaying = true
    this.state.isPaused = false
    // Recorded audio resumes mid-sentence; speech restarts the sentence.
    if (this.audio && this.canResumeAudio()) {
      this.playAudioSentence(true)
      return
    }
    this.speakCurrentSentence()
  }

  /** Stop narration and reset to beginning. */
  stop(): void {
    this.bumpGeneration()
    this.clearWatchdog()
    this.clearSpeakDelay()
    this.clearSentencePause()
    this.needsCancelDelay = false
    if (speechAvailable()) speechSynthesis.cancel()
    this.releaseAudio()
    this.state.isPlaying = false
    this.state.isPaused = false
    this.state.currentSentenceIndex = 0
    this.state.currentUtterance = null
    this.pendingResume = false
    this.erroredCurrent = false
    this.startedCurrent = false
    this.watchdogRetried = false
    this.chunks = []
  }

  /** Skip to next sentence. */
  next(): void {
    if (this.state.currentSentenceIndex < this.state.sentences.length - 1) {
      this.cancelSpeech()
      this.state.currentSentenceIndex += 1
      if (this.state.isPlaying) {
        this.speakCurrentSentence()
      }
    } else {
      this.stop()
      this.onEnd?.()
    }
  }

  /** Go to previous sentence (replay current or previous). */
  previous(): void {
    this.cancelSpeech()
    if (this.state.currentSentenceIndex > 0) {
      this.state.currentSentenceIndex -= 1
    }
    if (this.state.isPlaying) {
      this.speakCurrentSentence()
    }
  }

  /** Jump to a specific sentence index. */
  goToSentence(index: number): void {
    const clampedIndex = Math.max(0, Math.min(index, this.state.sentences.length - 1))
    this.cancelSpeech()
    this.state.currentSentenceIndex = clampedIndex
    if (this.state.isPlaying) {
      this.speakCurrentSentence()
    }
  }

  /** Replay current sentence from beginning. */
  replay(): void {
    this.cancelSpeech()
    this.speakCurrentSentence()
  }

  /** User-tap retry after a visible problem: clear it and replay the sentence. */
  retry(): void {
    this.clearProblem()
    this.pendingResume = false
    this.erroredCurrent = false
    this.replay()
  }

  /**
   * cancel() plus bookkeeping. Chrome drops a speak() issued immediately
   * after cancel(), so the next speak is queued behind a short delay.
   */
  private cancelSpeech(): void {
    this.bumpGeneration()
    this.clearWatchdog()
    this.needsCancelDelay = true
    if (speechAvailable()) speechSynthesis.cancel()
    if (this.audio && audioOwner === this.audioToken) this.audio.element.pause()
  }

  private bumpGeneration(): void {
    this.generation += 1
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null) {
      clearTimeout(this.watchdogTimer)
      this.watchdogTimer = null
    }
  }

  private clearSpeakDelay(): void {
    if (this.speakDelayTimer !== null) {
      clearTimeout(this.speakDelayTimer)
      this.speakDelayTimer = null
    }
  }

  private clearSentencePause(): void {
    if (this.sentencePauseTimer !== null) {
      clearTimeout(this.sentencePauseTimer)
      this.sentencePauseTimer = null
    }
  }

  private reportProblem(problem: NarrationProblem): void {
    this.problem = problem
    this.onProblem?.(problem)
  }

  /** Speak the current sentence. */
  private speakCurrentSentence(): void {
    const { currentSentenceIndex, sentences } = this.state
    if (currentSentenceIndex >= sentences.length) {
      this.stop()
      this.onEnd?.()
      return
    }

    const sentence = sentences[currentSentenceIndex]
    this.state.isPlaying = true
    this.state.isPaused = false
    this.onSentenceChange?.(currentSentenceIndex)
    if (this.audio) {
      this.playAudioSentence(false)
      return
    }
    this.chunks = splitForSpeaking(sentence.text)
    this.startChunk(0)
  }

  /**
   * Advance after a sentence finished (speech or recorded audio): pause for
   * the FAT-221 beat, then the next sentence, or end the track.
   */
  private finishSentence(): void {
    this.state.currentSentenceIndex += 1
    this.onSentenceChange?.(this.state.currentSentenceIndex)
    if (this.state.currentSentenceIndex < this.state.sentences.length) {
      // Between sentences: brief pause instead of an immediate speak (FAT-49).
      const index = this.state.currentSentenceIndex
      const pauseMs = pauseBetween(
        this.state.sentences[index - 1].text,
        this.state.sentences[index].text,
        this.config.sentencePauseMs,
      )
      if (pauseMs > 0) {
        this.scheduleSentencePause(pauseMs)
      } else {
        this.speakCurrentSentence()
      }
    } else {
      this.stop()
      this.onEnd?.()
    }
  }

  /** True when the shared element still holds this sentence, part-played. */
  private canResumeAudio(): boolean {
    if (!this.audio || audioOwner !== this.audioToken) return false
    const { element, urls } = this.audio
    const url = urls[this.state.currentSentenceIndex]
    return (
      url !== undefined &&
      element.src.endsWith(url) &&
      element.currentTime > 0 &&
      !element.ended
    )
  }

  /**
   * Play the current sentence's file (FAT-227). Same contract as speech:
   * generation tokens drop stale events, `playing` clears the watchdog,
   * `ended` advances with the FAT-221 pause, and any load failure or stall
   * falls back to Web Speech for the rest of this track.
   */
  private playAudioSentence(resumeInPlace: boolean): void {
    const audio = this.audio
    if (!audio) return
    const { element } = audio
    const url = audio.urls[this.state.currentSentenceIndex]
    const gen = this.generation
    audioOwner = this.audioToken
    this.startedCurrent = false

    element.onplaying = () => {
      if (gen !== this.generation) return
      this.startedCurrent = true
      this.clearWatchdog()
      this.clearProblem()
      this.updateMediaSessionState()
    }
    element.onended = () => {
      if (gen !== this.generation) return
      this.clearWatchdog()
      this.finishSentence()
    }
    element.onerror = () => {
      if (gen !== this.generation) return
      this.fallBackToSpeech()
    }

    if (!resumeInPlace) {
      element.src = url
      element.currentTime = 0
    }
    element.muted = false
    element.playbackRate = audioPlaybackRate(this.config.rate)
    element.preservesPitch = true
    ;(
      element as HTMLAudioElement & { webkitPreservesPitch?: boolean }
    ).webkitPreservesPitch = true
    this.setMediaSession()

    this.clearWatchdog()
    this.watchdogTimer = setTimeout(() => {
      this.watchdogTimer = null
      if (gen !== this.generation || this.startedCurrent) return
      this.fallBackToSpeech()
    }, NARRATION_TIMING.audioWatchdogMs)

    let played: Promise<void> | undefined
    try {
      played = element.play()
    } catch {
      played = Promise.reject(new Error('play() threw'))
    }
    played?.catch((error: unknown) => {
      if (gen !== this.generation) return
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        // Autoplay blocked: same banner and Retry path as blocked speech.
        this.clearWatchdog()
        this.state.isPlaying = false
        this.state.isPaused = false
        this.reportProblem({
          kind: 'speech-error',
          message: describeSpeechError('not-allowed'),
        })
        return
      }
      if (error instanceof DOMException && error.name === 'AbortError') return
      this.fallBackToSpeech()
    })
  }

  /**
   * A recorded file failed (missing, offline and uncached, undecodable, or
   * stalled): drop to Web Speech for the rest of this track and keep going
   * from the same sentence. Without speech, surface the usual problem.
   */
  private fallBackToSpeech(): void {
    this.bumpGeneration()
    this.clearWatchdog()
    this.releaseAudio()
    this.audio = null
    if (!speechAvailable()) {
      this.state.isPlaying = false
      this.state.isPaused = false
      this.reportProblem({
        kind: 'no-start',
        message:
          'The narration audio could not load. Check your connection, then tap Retry.',
      })
      return
    }
    if (this.voice === null) {
      void this.init()
    }
    if (this.state.isPlaying) this.speakCurrentSentence()
  }

  /** Stop the shared element if this engine is driving it. */
  private releaseAudio(): void {
    if (!this.audio || audioOwner !== this.audioToken) return
    const { element } = this.audio
    element.onplaying = null
    element.onended = null
    element.onerror = null
    element.pause()
    audioOwner = null
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'none'
    }
  }

  /** Lock-screen metadata and controls for the recorded narrator (FAT-227). */
  private setMediaSession(): void {
    if (
      !this.audio ||
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator)
    ) {
      return
    }
    const session = navigator.mediaSession
    try {
      if (typeof MediaMetadata !== 'undefined') {
        session.metadata = new MediaMetadata({
          title: this.audio.title,
          artist: 'Haunted Sidewalks',
          album: this.audio.album,
        })
      }
      // Lock-screen actions go through the engine so state stays truthful;
      // the sentence callback re-renders the on-screen controls.
      const notify = () => this.onSentenceChange?.(this.state.currentSentenceIndex)
      session.setActionHandler('play', () => {
        this.play()
        notify()
      })
      session.setActionHandler('pause', () => {
        this.pause()
        notify()
      })
      session.setActionHandler('previoustrack', () => this.previous())
      session.setActionHandler('nexttrack', () => this.next())
    } catch {
      // Older browsers reject unknown actions; metadata alone is fine.
    }
  }

  private updateMediaSessionState(): void {
    if (
      !this.audio ||
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator)
    ) {
      return
    }
    navigator.mediaSession.playbackState = this.state.isPlaying ? 'playing' : 'paused'
  }

  /**
   * Delay the next sentence by a short spoken pause (FAT-49). The
   * sentence-per-sentence machine-gun read is what makes TTS feel robotic;
   * a pause (base plus FAT-221 dramatic beats) lets the delivery breathe. The generation token cancels
   * a pending pause if the walker stops, skips, or pauses meanwhile.
   */
  private scheduleSentencePause(pauseMs: number): void {
    const gen = this.generation
    this.clearSentencePause()
    this.sentencePauseTimer = setTimeout(() => {
      this.sentencePauseTimer = null
      if (gen !== this.generation) return
      this.speakCurrentSentence()
    }, pauseMs)
  }

  /**
   * Speak a chunk, honoring the post-cancel delay when a cancel just ran.
   * A generation token guards against stale timers after stop()/cancel().
   */
  private startChunk(chunkIndex: number): void {
    if (this.needsCancelDelay) {
      this.needsCancelDelay = false
      const gen = this.generation
      this.clearSpeakDelay()
      this.speakDelayTimer = setTimeout(() => {
        this.speakDelayTimer = null
        if (gen !== this.generation) return
        this.speakChunk(chunkIndex)
      }, NARRATION_TIMING.cancelSpeakDelayMs)
      return
    }
    this.speakChunk(chunkIndex)
  }

  private speakChunk(chunkIndex: number): void {
    const text = this.chunks[chunkIndex]
    if (text === undefined) return
    const utterance = createUtterance(text, this.config, this.voice)

    const gen = this.generation
    this.startedCurrent = false
    this.erroredCurrent = false

    utterance.onstart = () => {
      this.startedCurrent = true
      this.watchdogRetried = false
      this.clearWatchdog()
      this.clearProblem()
      this.state.isPlaying = true
      this.state.isPaused = false
    }

    utterance.onend = () => {
      // iOS sometimes fires onend prematurely; check if we were interrupted
      if (this.pendingResume) {
        this.pendingResume = false
        return
      }
      if (gen !== this.generation) return
      // A real error already surfaced; do not advance on the trailing end.
      if (this.erroredCurrent) {
        this.erroredCurrent = false
        return
      }
      this.clearWatchdog()
      const nextChunk = chunkIndex + 1
      if (nextChunk < this.chunks.length) {
        // Next chunk of the same sentence: no cancel involved, speak at once.
        this.startChunk(nextChunk)
        return
      }
      this.finishSentence()
    }

    utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
      // Ignore 'interrupted' errors (happen on pause/cancel)
      if (event.error !== 'interrupted' && event.error !== 'canceled') {
        this.erroredCurrent = true
        this.clearWatchdog()
        this.state.isPlaying = false
        this.state.isPaused = false
        this.reportProblem({
          kind: 'speech-error',
          message: describeSpeechError(event.error),
        })
      }
      // If interrupted during play, we may need to resume
      if (this.state.isPlaying && event.error === 'interrupted') {
        this.pendingResume = true
      }
    }

    this.state.currentUtterance = utterance
    // resume() clears a stuck paused state and is a no-op otherwise; it must
    // run before speak() (Chrome workaround).
    if (typeof speechSynthesis.resume === 'function') {
      speechSynthesis.resume()
    }
    speechSynthesis.speak(utterance)
    this.armWatchdog(utterance, gen, chunkIndex)
  }

  /**
   * Watchdog: if `onstart` never fires after speak(), the walker hears
   * nothing while the UI says "playing". Surface it, cancel, and retry once.
   */
  private armWatchdog(
    utterance: SpeechSynthesisUtterance,
    gen: number,
    chunkIndex: number,
  ): void {
    this.clearWatchdog()
    this.watchdogTimer = setTimeout(() => {
      this.watchdogTimer = null
      if (gen !== this.generation) return
      if (this.state.currentUtterance !== utterance) return
      if (this.startedCurrent) return
      this.handleNoStart(chunkIndex)
    }, NARRATION_TIMING.watchdogMs)
  }

  private handleNoStart(chunkIndex: number): void {
    this.reportProblem({
      kind: 'no-start',
      message:
        'Audio did not start. Turn the media volume up, make sure the phone is not in silent or Do-Not-Disturb mode, then tap Retry.',
    })
    this.cancelSpeech()
    if (!this.watchdogRetried) {
      this.watchdogRetried = true
      this.startChunk(chunkIndex)
      return
    }
    // The retry also never started: stop pretending audio is playing.
    this.state.isPlaying = false
    this.state.isPaused = false
  }

  /** Check if speech synthesis is supported. */
  static isSupported(): boolean {
    return 'speechSynthesis' in window
  }

  /** Check if voices are loaded. */
  static areVoicesLoaded(): boolean {
    return speechSynthesis.getVoices().length > 0
  }
}
