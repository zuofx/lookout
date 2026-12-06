import pm2 from 'pm2'

let refs = 0
let connecting = null

function connectPm2() {
  return new Promise((resolve, reject) => {
    pm2.connect((err) => (err ? reject(err) : resolve()))
  })
}

/** Hold a shared PM2 daemon connection (refcount). Always pair with releasePm2() in finally. */
export async function acquirePm2() {
  refs += 1
  if (refs === 1) {
    connecting = connectPm2()
  }
  try {
    await connecting
  } catch (err) {
    // Caller still releases; clear the failed connect promise when last holder drops.
    if (refs <= 1) connecting = null
    throw err
  }
  return pm2
}

export function releasePm2() {
  refs = Math.max(0, refs - 1)
  if (refs === 0) {
    try {
      pm2.disconnect()
    } catch {
      // ignore
    }
    connecting = null
  }
}

export function pm2List() {
  return new Promise((resolve, reject) => {
    pm2.list((err, list) => (err ? reject(err) : resolve(list)))
  })
}

export function pm2Action(fn, id) {
  return new Promise((resolve, reject) => {
    fn.call(pm2, id, (err, proc) => (err ? reject(err) : resolve(proc)))
  })
}

export function pm2Start(opts) {
  return new Promise((resolve, reject) => {
    pm2.start(opts, (err, apps) => (err ? reject(err) : resolve(apps)))
  })
}

export function pm2Describe(id) {
  return new Promise((resolve, reject) => {
    pm2.describe(id, (err, list) => (err ? reject(err) : resolve(list || [])))
  })
}

export function pm2LaunchBus() {
  return new Promise((resolve, reject) => {
    pm2.launchBus((err, bus) => (err ? reject(err) : resolve(bus)))
  })
}

export function pm2SendLineToStdin(pmId, line, separator = '\n') {
  return new Promise((resolve, reject) => {
    if (typeof pm2.sendLineToStdin !== 'function') {
      reject(new Error('PM2 sendLineToStdin is unavailable'))
      return
    }
    pm2.sendLineToStdin(pmId, line, separator, (err, res) => (err ? reject(err) : resolve(res)))
  })
}

export { pm2 }
