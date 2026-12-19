import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'

export async function installPanelDriver({ main, appRoot, profile }) {
  const binary = join(profile, 'panel-driver.node')
  execFileSync('xcrun', [
    'clang++',
    '-std=c++17',
    '-fobjc-arc',
    '-shared',
    '-undefined',
    'dynamic_lookup',
    '-framework',
    'AppKit',
    '-I' + join(dirname(dirname(process.execPath)), 'include/node'),
    join(appRoot, 'scripts/panel-driver.mm'),
    '-o',
    binary
  ])
  await main.evaluate(`(() => {
    const driver = {exports:{}}
    process.dlopen(driver, ${JSON.stringify(binary)})
    globalThis.inspectOrb = driver.exports.inspectOrb
    globalThis.inspectToast = driver.exports.inspectToast
    return true
  })()`)
}

export async function checkNativePanels({ main, renderer, profile, waitFor }) {
  const click = (selector) =>
    renderer.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  // Change the disposable app's appearance only, without altering macOS settings.
  const theme = "process.mainModule.require('electron').nativeTheme.themeSource"
  const original = await main.evaluate(theme)
  try {
    for (const mode of ['dark', 'light']) {
      await main.evaluate(`${theme} = '${mode}'`)
      await waitFor(`matchMedia('(prefers-color-scheme: ${mode})').matches`)
      const appearance = await renderer.evaluate(`(async () => {
        const row = document.querySelector('.task-row')
        await Promise.allSettled(row.getAnimations().map(a => a.finished))
        const ctx = document.createElement('canvas').getContext('2d')
        ctx.fillStyle = getComputedStyle(document.querySelector('.task-title')).color
        ctx.fillRect(0,0,1,1)
        const button = document.querySelector('[data-window-action]')
        return {
          title: ctx.getImageData(0,0,1,1).data[0],
          shadow: getComputedStyle(button).boxShadow,
          native: document.documentElement.hasAttribute('data-native-actions')
        }
      })()`)
      assert(
        mode === 'dark' ? appearance.title > 200 : appearance.title < 55,
        `Unexpected ${mode} task text brightness: ${appearance.title}`
      )
      if (appearance.native) assert.equal(appearance.shadow, 'none')
    }
  } finally {
    await main.evaluate(`${theme} = ${JSON.stringify(original)}`)
  }
  console.log('System appearance changes: task contrast and native glass passed')
  const expectToast = async (message) => {
    await waitFor(
      `document.querySelector('[role=status]')?.textContent === ${JSON.stringify(message)}`
    )
    await new Promise((resolve) => setTimeout(resolve, 250))
    assert.equal(await main.evaluate('globalThis.inspectToast()'), message)
    assert.equal(await renderer.evaluate('!!document.querySelector(".app-toast")'), false)
  }
  await click('button[aria-label="Refresh"]')
  await expectToast('Tasks refreshed')
  await expectToast('')
  console.log('Native refresh toast: material, layout, hit testing and dismissal passed')
  // Optimistic labels can change before the main process receives the mutation.
  const expectUpdate = async (expected) => {
    let actual
    for (let attempt = 0; attempt < 40; attempt++) {
      actual = await main.evaluate('globalThis.nopinLayoutFixture.lastUpdate')
      if (actual?.field === expected.field && actual.value === expected.value) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.deepEqual(actual, expected)
  }
  await click('.task-row button[aria-haspopup="menu"]')
  await waitFor(
    `document.querySelector('.task-row .glass-status').textContent.trim() === 'In progress'`
  )
  await expectUpdate({ field: 'status', value: 'In progress' })
  await expectToast('Changes saved')
  const statusMenu = (selected) =>
    renderer.evaluate(`window.windowAPI.taskPanel({
      kind:'status', labels:['Not started','On hold','In progress','Done'],
      colors:['#e03e3e','#6940a5','#0b6e99','#0f7b6c'], selected:${selected},
      anchor:{x:16,y:216,width:77,height:24}
    })`)
  assert.equal(await statusMenu(1), '2')
  assert.equal(await statusMenu(2), 'cancel')
  // Simulate a missing addon handle only in the disposable test window.
  await main.evaluate(`(() => {
    const win = process.mainModule.require('electron').BrowserWindow.getAllWindows()[0]
    const original = win.getNativeWindowHandle
    globalThis.restoreHandle = () => { win.getNativeWindowHandle = original }
    win.getNativeWindowHandle = () => Buffer.alloc(0)
    return true
  })()`)
  try {
    assert.equal(await statusMenu(1), null)
    await click('.task-row button[aria-haspopup="menu"]')
    await waitFor(`!!document.querySelector('.status-menu [aria-checked="true"]')`)
    assert(
      await renderer.evaluate(`(() => {
        const row = document.querySelector('.status-menu [aria-checked="true"]')
        const mark = row.querySelector('.app-icon').getBoundingClientRect()
        const label = row.querySelector('.glass-status').getBoundingClientRect()
        return mark.left > label.right && row.getBoundingClientRect().right - mark.right <= 10
      })()`)
    )
    await renderer.evaluate(`document.querySelector('.status-menu').dispatchEvent(
      new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))`)
    await waitFor('!document.querySelector(".status-menu")')
  } finally {
    await main.evaluate('globalThis.restoreHandle()')
  }
  console.log('Status menu: native selection, cancellation and trailing fallback checkmark passed')
  const calendar = (date) =>
    renderer.evaluate(`window.windowAPI.taskPanel({
      kind:'date', date:'${date}', anchor:{x:132,y:216,width:54,height:24}
    })`)
  assert.equal(await calendar('2026-11-26'), 'cancel')
  assert.equal(await calendar('2028-03-12'), '2028-02-29')
  assert.equal(await calendar('2026-12-31'), '2027-01-01')
  const today = await renderer.evaluate("new Date().toLocaleDateString('sv-SE')")
  await click('.task-row .task-due')
  await waitFor(
    `document.querySelector('.task-row .task-due').getAttribute('aria-label').startsWith('Due ')`
  )
  await expectUpdate({ field: 'due', value: today })
  await click('.task-row .task-due')
  await waitFor(
    `document.querySelector('.task-row .task-due').getAttribute('aria-label') === 'Set due date'`
  )
  await expectUpdate({ field: 'due', value: null })
  console.log('Calendar: month navigation, escape, leap day, keyboard, today and clear passed')
  const wasDark = await renderer.evaluate("matchMedia('(prefers-color-scheme: dark)').matches")
  await click('footer button')
  await waitFor('!!document.documentElement.dataset.nativeSettings')
  await waitFor(
    '!document.documentElement.dataset.nativeSettings && !document.querySelector(".settings-panel")'
  )
  const { readFileSync } = await import('node:fs')
  const config = JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8'))
  assert.equal(config.settingsTransparency, undefined)
  assert.equal(config.darkMode, !wasDark)
  assert.equal(await main.evaluate(theme), wasDark ? 'light' : 'dark')
  await waitFor(`matchMedia('(prefers-color-scheme: dark)').matches === ${!wasDark}`)
  await main.evaluate(`${theme} = ${JSON.stringify(original)}`)
  console.log('Native settings: appearance switch applied to both windows and persisted on Cancel')
  // Inject only synthetic field IDs through the same native bridge. No token,
  // live schema fetch or persistence is involved in this round trip.
  const mapping = await main.evaluate(`new Promise(resolve => {
    const {app, BrowserWindow} = process.mainModule.require('electron')
    const addon = {exports:{}}
    process.dlopen(addon, app.getAppPath() + '/resources/native/window_shape.node')
    const handle = BrowserWindow.getAllWindows()[0].getNativeWindowHandle()
    const panel = addon.exports.taskPanel
    let selection = null
    panel(handle,JSON.stringify({kind:'settings', configured:true, url:''}),raw=>{
      const event = JSON.parse(raw)
      if (event.action === 'schema') {
        const item = (name,id) => [{name,id,selected:true}]
        panel(handle,JSON.stringify({action:'schema',fields:{
          textPropertyId:[{id:'summary',name:'Description'}, ...item('Task','title')],
          statusPropertyId:item('Status','status'),
          timePropertyId:[...item('Due date','due'), {id:'expected',name:'预计完成日期 (Expected completion)'}]
        }}))
      } else if (event.action === 'mapping') {
        selection = event.mapping
        panel(handle,JSON.stringify({action:'mapping'}))
      } else resolve(selection)
    })
  })`)
  assert.deepEqual(mapping, {
    textPropertyId: 'title',
    statusPropertyId: 'status',
    timePropertyId: 'due'
  })
  console.log('AppKit mapping menus: below each row, selection and save passed')
  // Also cover the previous HTML form with its native NSAlert.
  await main.evaluate(`(() => {
    const {ipcMain} = process.mainModule.require('electron')
    ipcMain.removeHandler('settings:openNative')
    ipcMain.handle('settings:openNative', () => 'unavailable')
    return true
  })()`)
  await click('footer button')
  await waitFor(`!!document.querySelector('.settings-disconnect')`)
  await click('.settings-disconnect')
  await waitFor(`!!document.querySelector('.settings-disconnect:disabled')`)
  await waitFor(
    `!!document.querySelector('.settings-disconnect:enabled') && !document.querySelector('.settings-confirm-panel')`
  )
  assert.equal(await main.evaluate('!!globalThis.nopinLayoutFixture.cleared'), false)
  console.log('AppKit passed: status selection, leap day, clear date, safe sheet cancellation')
}
