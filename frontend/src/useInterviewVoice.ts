import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { MAX_ANSWER_CHARS } from './api'

interface VoiceRecognizer {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: (event: SpeechRecognitionEvent) => void
  onerror: (event: { error: string }) => void
  onend: () => void
  start(): void
  stop(): void
  abort(): void
}

const speechWindow = window as Window & {
  SpeechRecognition?: new () => VoiceRecognizer
  webkitSpeechRecognition?: new () => VoiceRecognizer
}
const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition
const isReadAloudSupported = Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance)

const recognitionErrors: Record<string, string> = {
  'not-allowed': 'Allow microphone access in your browser to speak an answer.',
  'service-not-allowed': 'Your browser blocked speech recognition.',
  'audio-capture': 'Microphone unavailable. Check your audio input.',
  network: 'Speech recognition lost its connection. Try again or type your answer.',
  'no-speech': 'No speech detected. Try speaking again.',
}

export function useInterviewVoice(
  awaitingAnswer: boolean,
  question: { id: string; content: string } | undefined,
  setAnswerText: Dispatch<SetStateAction<string>>,
) {
  const activeRecognizer = useRef<VoiceRecognizer | null>(null)
  const lastSpokenId = useRef<string | null>(null)
  const [readAloud, setReadAloud] = useState(false)
  const [recording, setRecording] = useState(false)
  const [interimTranscript, setInterimTranscript] = useState('')
  const [voiceError, setVoiceError] = useState('')

  function stopVoice() {
    const recognizer = activeRecognizer.current
    activeRecognizer.current = null
    recognizer?.abort()
    window.speechSynthesis?.cancel()
    setRecording(false)
    setInterimTranscript('')
    setVoiceError('')
  }

  useEffect(() => {
    if (awaitingAnswer) return stopVoice
  }, [awaitingAnswer])

  useEffect(() => {
    if (!readAloud || !awaitingAnswer || !question || recording) return
    if (lastSpokenId.current === question.id) return
    lastSpokenId.current = question.id
    const utterance = new SpeechSynthesisUtterance(question.content)
    utterance.lang = 'en-US'
    window.speechSynthesis.speak(utterance)
  }, [readAloud, awaitingAnswer, question, recording])

  function toggleReadAloud() {
    if (readAloud) {
      window.speechSynthesis.cancel()
      lastSpokenId.current = null
    }
    setReadAloud(!readAloud)
  }

  function toggleRecording() {
    if (!Recognition) return
    if (activeRecognizer.current) {
      activeRecognizer.current.stop()
      return
    }
    window.speechSynthesis?.cancel()
    setVoiceError('')
    try {
      const recognizer = new Recognition()
      recognizer.continuous = true
      recognizer.interimResults = true
      recognizer.lang = 'en-US'
      recognizer.onresult = ({ results, resultIndex }) => {
        if (activeRecognizer.current !== recognizer) return
        const interimWords = []
        for (let index = 0; index < results.length; index++) {
          const result = results[index]
          const transcript = result[0].transcript.trim()
          if (!result.isFinal) {
            interimWords.push(transcript)
          } else if (index >= resultIndex && transcript) {
            setAnswerText((previousAnswer) => {
              const separator = /\S$/.test(previousAnswer) ? ' ' : ''
              return (previousAnswer + separator + transcript).slice(0, MAX_ANSWER_CHARS)
            })
          }
        }
        setInterimTranscript(interimWords.join(' '))
      }
      recognizer.onend = () => {
        if (activeRecognizer.current !== recognizer) return
        activeRecognizer.current = null
        setRecording(false)
        setInterimTranscript('')
      }
      recognizer.onerror = ({ error }) => {
        if (activeRecognizer.current !== recognizer) return
        recognizer.onend()
        setVoiceError(recognitionErrors[error] ?? 'Speech recognition failed. Try again or type your answer.')
      }
      activeRecognizer.current = recognizer
      recognizer.start()
      setRecording(true)
    } catch {
      activeRecognizer.current = null
      setVoiceError('Could not start voice input. Check microphone permissions.')
    }
  }

  return {
    isVoiceInputSupported: Boolean(Recognition), isReadAloudSupported,
    readAloud, toggleReadAloud, recording, toggleRecording,
    interimTranscript, voiceError, stopVoice,
  }
}
