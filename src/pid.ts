export interface PidParam {
  kP: number
  kI: number
  kD: number
}

export interface PidState {
  prevError: number
  integral: number
}

export interface PidControl {
  target: number
  dt: number
  outputLimit: number
}

export const updatePid = (
  target: number,
  curr: number,
  dt: number,
  param: PidParam,
  state: PidState,
): number => {
  const error = target - curr
  const integral = state.integral += error * dt
  const derivative = (error - state.prevError) / dt
  const output = (
    param.kP * error +
    param.kI * integral +
    param.kD * derivative
  )
  state.prevError = error
  return output
}