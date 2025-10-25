<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { updatePid, type PidParam, type PidControl, type PidState } from './pid'
import { keys } from 'remeda'

interface PidSample {
  time: number
  curr: number
  output: number
  isStablePoint: boolean
}

interface PidDebug {
  timeScale: number
  timeWindow: number
  errorEpsilon: number
  outputEpsilon: number
}

interface Point {
  x: number
  y: number
}

const loadStorage = <T>(key: string): T | null => {
  const item = localStorage.getItem(key)
  if (! item) return null
  try {
    return JSON.parse(item) as T
  }
  catch {
    return null
  }
}

const useStorageReactive = <T extends object>(key: string, initialValue: T) => {
  const data = reactive<T>(loadStorage<T>(key) ?? initialValue)
  watch(data, (newValue) => {
    localStorage.setItem(key, JSON.stringify(newValue))
  })
  return data
}

const MAX_ERROR_RATIO = 1.25
const maxSampleCount = ref(20)

const history = reactive<PidSample[]>([])
const maxError = ref(0)
const canvas = useTemplateRef('pidCanvas')

const pidParam: PidParam = useStorageReactive('pidParam', {
  kP: 1,
  kI: 0.7,
  kD: -0.3,
})

const pidState: PidState = reactive({
  integral: 0,
  prevError: 0,
})

const pidControl: PidControl = useStorageReactive('pidControl', {
  target: 10,
  dt: 0.02,
  outputLimit: 10,
})

const pidDebug: PidDebug = useStorageReactive('pidDebug', {
  timeScale: 5,
  timeWindow: 10,
  errorEpsilon: 0.3,
  outputEpsilon: 0.3,
})

const time = ref(0)
const stableTime = ref<number | null>(null)
const curr = ref(0)
const output = ref(0)

const resetState = () => {
  time.value = 0
  stableTime.value = null
  curr.value = 0
  output.value = 0
  history.splice(0, history.length)
  pidState.integral = 0
  pidState.prevError = pidControl.target
}
resetState()

const pidParamInput: PidParam = reactive({ ...pidParam })
const applyPidParam = () => {
  for (const key of keys(pidParamInput)) {
    pidParam[key] = pidParamInput[key]
  }
}

const pidControlInput: PidControl = reactive({ ...pidControl })
const applyPidControl = () => {
  for (const key of keys(pidControlInput)) {
    pidControl[key] = pidControlInput[key]
  }
}

const REAL_MAX_SAMPLE_COUNT = 256

const pidDebugInput: PidDebug = reactive({ ...pidDebug })
const applyPidDebug = () => {
  for (const key of keys(pidDebugInput)) {
    pidDebug[key] = pidDebugInput[key]
  }
}

watch([pidParam, pidControl, pidDebug], () => {
  const error = Math.abs(curr.value - pidControl.target)
  maxError.value = Math.max(error * MAX_ERROR_RATIO, 10)
  maxSampleCount.value = Math.max(Math.ceil(pidDebug.timeWindow / pidControl.dt), 20)
}, { immediate: true })

const MIN_INTERVAL = 20

const running = ref(false)

onMounted(() => {
  const canvasEl = canvas.value!
  const ctx = canvasEl.getContext('2d')!

  const drawLine = (ctx: CanvasRenderingContext2D, start: Point, end: Point, color: string) => {
    ctx.strokeStyle = color
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
    ctx.stroke()
  }

  const drawPoint = (ctx: CanvasRenderingContext2D, point: Point, color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(point.x, point.y, 2, 0, Math.PI * 2)
    ctx.fill()
  }

  const update = () => {
    const { dt, target } = pidControl
    const { errorEpsilon, outputEpsilon } = pidDebug

    const logicOutput = updatePid(target, curr.value, dt, pidParam, pidState)
    output.value = Math.max(Math.min(logicOutput, pidControl.outputLimit), -pidControl.outputLimit)
    curr.value += output.value * dt
    time.value += dt
    
    const isStablePoint = (
      stableTime.value === null &&
      Math.abs(curr.value - target) < errorEpsilon &&
      Math.abs(output.value) < outputEpsilon
    )
    if (isStablePoint) {
      stableTime.value = time.value
      running.value = false
    }

    canvasEl.width = canvasEl.clientWidth
    canvasEl.height = canvasEl.clientHeight

    const now: PidSample = {
      time: time.value,
      curr: curr.value,
      output: output.value,
      isStablePoint,
    }

    while (history.length + 1 > maxSampleCount.value) history.shift()
    history.push(now)

    const { width, height } = canvasEl
    ctx.clearRect(0, 0, width, height)

    const padding = 20
    const graphWidth = width - padding * 2
    const graphHeight = height - padding * 2

    const transform = (index: number, value: number, type: 'error' | 'output'): Point => {
      const maxY = type === 'error' ? maxError.value : maxError.value * pidParam.kP
      const x = padding + (index / maxSampleCount.value) * graphWidth
      const y = padding + graphHeight / 2 * (1 - value / maxY)
      return { x, y }
    }

    drawLine(ctx, transform(0, 0, 'error'), transform(maxSampleCount.value, 0, 'error'), 'white')
    drawLine(ctx, transform(0, maxError.value, 'error'), transform(0, -maxError.value, 'error'), 'white')

    const indexStep = Math.max(1, Math.ceil(maxSampleCount.value / REAL_MAX_SAMPLE_COUNT))

    for (let index = 0; index < history.length; index ++) {
      const sample = history[index]!
      if (index % indexStep !== 0 && ! sample.isStablePoint) continue
      drawPoint(ctx, transform(index, sample.curr - target, 'error'), 'lightcoral')
      drawPoint(ctx, transform(index, sample.output, 'output'), 'lightskyblue')
      if (sample.isStablePoint) {
        drawLine(ctx, transform(index, maxError.value, 'error'), transform(index, -maxError.value, 'error'), 'lightgreen')
      }
    }
  }

  const updateFrame = async () => {
    if (! running.value) return

    const expectedInterval = pidControl.dt * 1000 / pidDebug.timeScale
    const updateCount = Math.max(1, Math.floor(MIN_INTERVAL / expectedInterval))

    const _update = (n: number) => {
      update()
      requestAnimationFrame(n === 1
        ? () => setTimeout(updateFrame, MIN_INTERVAL)
        : () => _update(n - 1)
      )
    }

    _update(updateCount)
  }

  watch(running, newRunning => {
    if (newRunning) updateFrame()
  })

  running.value = true
})

onUnmounted(() => {
  running.value = false
})
</script>

<template>
  <div class="root column">
    <h1>PID Demo</h1>

    <div class="row grow gap">
      <div class="column gap">
        <div class="section grow">
          <div class="header">Param</div>
          <label>
            <span class="label">kP</span>
            <input type="number" v-model.number="pidParamInput.kP" step="0.01" />
          </label>
          <label>
            <span class="label">kI</span>
            <input type="number" v-model.number="pidParamInput.kI" step="0.01" />
          </label>
          <label>
            <span class="label">kD</span>
            <input type="number" v-model.number="pidParamInput.kD" step="0.01" />
          </label>

          <div>
            <button @click="applyPidParam">Apply</button>
            <button @click="applyPidParam(), resetState()">Apply & Reset</button>
          </div>
        </div>

        <div class="section grow">
          <div class="header">Control</div>
          <label>
            <span class="label">dt</span>
            <input type="number" v-model.number="pidControlInput.dt" step="0.01" />
            <span class="unit">s</span>
          </label>
          <label>
            <span class="label">target</span>
            <input type="number" v-model.number="pidControlInput.target" step="0.1" />
            <span class="unit">m</span>
          </label>
          <label>
            <span class="label">outputLimit</span>
            <input type="number" v-model.number="pidControlInput.outputLimit" step="0.1" />
            <span class="unit">m/s</span>
          </label>

          <div>
            <button @click="applyPidControl">Apply</button>
            <button @click="applyPidControl(), resetState()">Apply & Reset</button>
          </div>
        </div>

        <div class="section grow">
          <div class="header">Debug</div>
          <label>
            <span class="label">timeScale</span>
            <input type="number" v-model.number="pidDebugInput.timeScale" step="0.1" />
            <span class="unit">x</span>
          </label>
          <label>
            <span class="label">timeWindow</span>
            <input type="number" v-model.number="pidDebugInput.timeWindow" step="1" />
            <span class="unit">s</span>
          </label>
          <label>
            <span class="label">errorEpsilon</span>
            <input type="number" v-model.number="pidDebugInput.errorEpsilon" step="0.01" />
            <span class="unit">m</span>
          </label>
          <label>
            <span class="label">outputEpsilon</span>
            <input type="number" v-model.number="pidDebugInput.outputEpsilon" step="0.01" />
            <span class="unit">m/s</span>
          </label>

          <button @click="applyPidDebug">Apply</button>
        </div>
      </div>

      <div class="column grow gap">
        <div class="section">
          <div class="header">State</div>

          <div class="row gap">
            <div class="column">
              <div>
                <div class="label">curr</div>
                <span class="value">{{ curr.toFixed(2) }}</span>
                <span class="unit">m</span>
              </div>
              <div>
                <div class="label" style="color: lightcoral;">error</div>
                <span class="value">{{ (curr - pidControl.target).toFixed(2) }}</span>
                <span class="unit">m</span>
              </div>
              <div>
                <div class="label" style="color: lightskyblue;">output</div>
                <span class="value">{{ output.toFixed(2) }}</span>
                <span class="unit">m/s</span>
              </div>
            </div>

            <div class="column">
              <div>
                <div class="label">time</div>
                <span class="value">{{ time.toFixed(2) }}</span>
                <span class="unit">s</span>
              </div>

              <div>
                <div class="label">stableTime</div>
                <span class="value" :style="{ color: stableTime === null ? 'grey' : 'lightgreen' }">
                  {{ stableTime === null ? '...' : stableTime.toFixed(2) }}
                </span>
                <span class="unit">s</span>
              </div>
            </div>
          </div>

          <div>
            <button @click="resetState">Reset</button>
            <button @click="running = ! running">{{ running ? 'Pause' : 'Resume' }}</button>
          </div>
        </div>

        <div class="section grow">
          <div class="header">Graph</div>
          <canvas ref="pidCanvas"></canvas>
        </div>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.root {
  font-family: monospace;
  box-sizing: border-box;
  padding: 2em;
  height: 100vh;
}

h1 {
  text-align: center;
}

.grow {
  flex: 1;
}

.column {
  display: flex;
  flex-direction: column;
}

.row {
  display: flex;
  flex: 1;
  justify-content: center;
}

.gap {
  gap: 1em;
}

.gap-s {
  gap: .5em;
}

.pad {
  padding: 1em;
}

.border {
  border: 1px solid white;
}

.section {
  @extend .gap-s, .pad, .border;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.header {
  font-weight: bold;
  font-size: 1rem;
}

.label {
  display: inline-block;
  width: 6rem;
}

.value, input {
  display: inline-block;
  width: 4rem;
  color: lightskyblue;
}
.unit {
  color: grey;
}

input, button {
  border: solid 1px white;
  outline: none;
  border-width: 0 0 1px 0;
  font: inherit;
}

input:focus, button:focus, input:active, button:active {
  border-color: lightskyblue;
}

button + button {
  margin-left: .5rem;
}

canvas {
  width: 100%;
  height: 100%;
}
</style>
