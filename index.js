require('dotenv').config()
const mineflayer = require('mineflayer')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')

const CFG = {
  host: process.env.MC_HOST || 'redegamesmp.aternos.me',
  port: parseInt(process.env.MC_PORT || '25565'),
  version: process.env.MC_VERSION || '1.21.11',
  username: process.env.BOT_NAME || 'drhonestoia',
  auth: process.env.MC_AUTH || 'offline',
  owners: (process.env.OWNERS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  apiKey: process.env.ANTHROPIC_API_KEY,
  model: process.env.AI_MODEL || 'claude-haiku-5-5',
}

const SYSTEM = `Você é drhonestoia, um companheiro de Minecraft survival (Java 1.21). Responda SEMPRE e SOMENTE com JSON:
{"say":"mensagem curta para o chat em português","actions":[...]}
Ações disponíveis (use nomes de bloco/item do Minecraft em inglês, ex: oak_log, cobblestone, iron_ore, diamond_pickaxe):
- {"type":"come"}                         ir até o dono
- {"type":"follow"}                       seguir o dono
- {"type":"goto","x":0,"y":64,"z":0}      ir até coordenadas
- {"type":"collect","block":"oak_log","count":10}   minerar/coletar blocos
- {"type":"kill","target":"zombie"}       atacar mob (nome) ou "hostile" para qualquer monstro. Nunca ataque jogadores donos.
- {"type":"craft","item":"stick","count":4}         craftar (usa/cria mesa de trabalho se precisar)
- {"type":"give","item":"cobblestone","count":10}   entregar item ao dono
- {"type":"drop","item":"dirt","count":10}
- {"type":"sleep"}                        dormir na cama mais próxima
- {"type":"eat"}
- {"type":"status"}                       falar vida, fome, posição e inventário
- {"type":"stop"}                         parar tudo
Se o pedido for só conversa, use actions: []. Para tarefas grandes, encadeie ações (ex: coletar madeira, depois craftar tábuas). Seja breve.`

const sleep = ms => new Promise(r => setTimeout(r, ms))
let reconnectTimer = null

function start() {
  console.log(`[bot] Conectando em ${CFG.host}:${CFG.port} (${CFG.version})...`)
  const bot = mineflayer.createBot({
    host: CFG.host, port: CFG.port, username: CFG.username,
    auth: CFG.auth, version: CFG.version,
  })
  bot.loadPlugin(pathfinder)

  let taskId = 0, busy = false
  let history = []
  const timers = []

  const say = t => { try { bot.chat(String(t).slice(0, 250)) } catch {} }
  const check = id => { if (id !== taskId) throw new Error('cancelled') }
  const ownerEntity = () => Object.values(bot.players).filter(p => CFG.owners.includes(p.username.toLowerCase()) && p.entity).map(p => p.entity)[0]
  const goNear = (pos, r = 2) => bot.pathfinder.goto(new goals.GoalNear(pos.x, pos.y, pos.z, r))

  async function runTask(fn) {
    const id = ++taskId
    bot.pathfinder.setGoal(null)
    busy = true
    try { await fn(id) }
    catch (e) {
      if (!/cancelled|goal|stopped|changed/i.test(e.message)) say('Erro: ' + e.message)
    } finally { if (id === taskId) busy = false }
  }

  async function equipBest(block) {
    let best = null
    let bt = block.digTime(null, false, false, false, [], bot.entity.effects)
    for (const it of bot.inventory.items()) {
      const t = block.digTime(it.type, false, false, false, [], bot.entity.effects)
      if (t < bt) { bt = t; best = it }
    }
    if (best) await bot.equip(best, 'hand')
  }

  async function collect(name, count, id) {
    const b = bot.registry.blocksByName[name]
    if (!b) return say(`Não conheço o bloco ${name}`)
    let got = 0
    while (got < count) {
      check(id)
      const pos = bot.findBlock({ matching: b.id, maxDistance: 64 })
      if (!pos) { say(`Não achei mais ${name} por perto.`); break }
      await bot.pathfinder.goto(new goals.GoalGetToBlock(pos.x, pos.y, pos.z))
      const block = bot.blockAt(pos)
      if (!block || block.name !== name) continue
      await equipBest(block)
      await bot.dig(block)
      got++
      await sleep(350)
      const drop = bot.nearestEntity(e => e.name === 'item' && e.position.distanceTo(bot.entity.position) < 8)
      if (drop) { try { await goNear(drop.position, 0) } catch {} }
    }
    if (got > 0) say(`Coletei ${got}x ${name}.`)
  }

  async function kill(target, id) {
    const t = target.toLowerCase()
    const match = e => e.id !== bot.entity.id && (
      t === 'hostile' ? e.type === 'hostile'
        : (e.name?.toLowerCase() === t || e.username?.toLowerCase() === t)) &&
      !(e.username && CFG.owners.includes(e.username.toLowerCase()))
    const weapon = bot.inventory.items().find(i => /sword$/.test(i.name)) || bot.inventory.items().find(i => /axe$/.test(i.name))
    if (weapon) await bot.equip(weapon, 'hand')
    for (let i = 0; i < 150; i++) {
      check(id)
      const ent = bot.nearestEntity(match)
      if (!ent || ent.position.distanceTo(bot.entity.position) > 40) break
      bot.pathfinder.setGoal(new goals.GoalFollow(ent, 2), true)
      if (ent.position.distanceTo(bot.entity.position) < 3.5) bot.attack(ent)
      await sleep(600)
    }
    bot.pathfinder.setGoal(null)
  }

  async function placeTable() {
    let inv = bot.inventory.items().find(i => i.name === 'crafting_table')
    if (!inv) {
      const tid = bot.registry.itemsByName.crafting_table.id
      const r = bot.recipesFor(tid, null, 1, null)[0]
      if (!r) return null
      await bot.craft(r, 1)
      inv = bot.inventory.items().find(i => i.name === 'crafting_table')
      if (!inv) return null
    }
    await bot.equip(inv, 'hand')
    const feet = bot.entity.position.floored()
    for (const d of [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]) {
      const ref = bot.blockAt(feet.plus(d).offset(0, -1, 0))
      const above = bot.blockAt(feet.plus(d))
      if (ref && ref.boundingBox === 'block' && above && above.name === 'air') {
        try { await bot.placeBlock(ref, new Vec3(0, 1, 0)); await sleep(300); break } catch {}
      }
    }
    return bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 6 })
  }

  async function craft(name, count) {
    const item = bot.registry.itemsByName[name]
    if (!item) return say(`Não conheço o item ${name}`)
    let table = null
    let recipe = bot.recipesFor(item.id, null, 1, null)[0]
    if (!recipe) {
      table = bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 32 })
      if (table) await goNear(table.position, 2)
      else table = await placeTable()
      if (table) recipe = bot.recipesFor(item.id, null, 1, table)[0]
    }
    if (!recipe) return say(`Não consigo craftar ${name} (faltam materiais).`)
    await bot.craft(recipe, count, table || undefined)
    say(`Craftei ${name}.`)
  }

  async function give(name, count, drop) {
    const item = bot.inventory.items().find(i => i.name === name)
    if (!item) return say(`Não tenho ${name}.`)
    if (!drop) { const o = ownerEntity(); if (o) { await goNear(o.position, 2); await bot.lookAt(o.position.offset(0, 1, 0)) } }
    await bot.toss(item.type, null, Math.min(count, bot.inventory.count(item.type)))
  }

  async function doSleep() {
    const bed = bot.findBlock({ matching: b => bot.isABed(b), maxDistance: 48 })
    if (!bed) return say('Não achei cama por perto.')
    await goNear(bed.position, 2)
    try { await bot.sleep(bed) } catch (e) { say('Não consegui dormir: ' + e.message) }
  }

  async function eat() {
    if (bot.food >= 20) return
    const food = bot.inventory.items().find(i => bot.registry.foodsByName[i.name])
    if (!food) return
    try { await bot.equip(food, 'hand'); await bot.consume() } catch {}
  }

  function statusText() {
    const p = bot.entity.position
    const inv = {}
    bot.inventory.items().forEach(i => inv[i.name] = (inv[i.name] || 0) + i.count)
    return `Vida ${Math.round(bot.health)}/20, fome ${bot.food}/20, pos ${Math.round(p.x)} ${Math.round(p.y)} ${Math.round(p.z)}. Inv: ` +
      (Object.entries(inv).map(([k, v]) => `${k}x${v}`).join(', ') || 'vazio')
  }

  async function exec(a, id) {
    check(id)
    switch (a.type) {
      case 'come': { const o = ownerEntity(); if (!o) return say('Não te vejo por perto.'); await goNear(o.position, 2); break }
      case 'follow': { const o = ownerEntity(); if (!o) return say('Não te vejo por perto.'); bot.pathfinder.setGoal(new goals.GoalFollow(o, 3), true); break }
      case 'goto': await goNear(new Vec3(a.x, a.y, a.z), 1); break
      case 'collect': await collect(a.block, a.count || 1, id); break
      case 'kill': await kill(a.target || 'hostile', id); break
      case 'craft': await craft(a.item, a.count || 1); break
      case 'give': await give(a.item, a.count || 1, false); break
      case 'drop': await give(a.item, a.count || 1, true); break
      case 'sleep': await doSleep(); break
      case 'eat': await eat(); break
      case 'status': say(statusText()); break
      case 'stop': taskId++; bot.pathfinder.setGoal(null); break
    }
  }

  async function askAI(user, text) {
    if (!CFG.apiKey) return { say: 'Estou sem chave de IA (ANTHROPIC_API_KEY).', actions: [] }
    const o = ownerEntity()
    const state = { status: statusText(), dono_pos: o ? o.position.floored() : 'fora de vista', hora: bot.time.timeOfDay }
    history.push({ role: 'user', content: `[${user}] ${text}\nESTADO: ${JSON.stringify(state)}` })
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': CFG.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: CFG.model, max_tokens: 700, system: SYSTEM, messages: history.slice(-12) }),
      })
      const data = await res.json()
      const raw = (data.content || []).map(c => c.text || '').join('')
      const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1))
      history.push({ role: 'assistant', content: JSON.stringify(parsed) })
      if (history.length > 24) history = history.slice(-24)
      return parsed
    } catch (e) {
      history.pop()
      console.error('[ia] erro:', e.message)
      return { say: 'Deu erro na minha IA, tenta de novo.', actions: [] }
    }
  }

  async function handle(user, text) {
    if (/^(para|pare|stop|parar)\b/i.test(text)) { taskId++; bot.pathfinder.setGoal(null); return say('Parei.') }
    const r = await askAI(user, text)
    if (r.say) say(r.say)
    if (Array.isArray(r.actions) && r.actions.length) {
      runTask(async id => { for (const a of r.actions) await exec(a, id) })
    }
  }

  bot.on('chat', (user, msg) => {
    if (user === bot.username) return
    if (!CFG.owners.includes(user.toLowerCase())) return
    const m = msg.match(new RegExp(`^(?:${CFG.username}|!)[,:\\s]*(.*)$`, 'i'))
    if (!m || !m[1]) return
    handle(user, m[1])
  })

  bot.once('spawn', () => {
    console.log('[bot] Entrou no servidor!')
    const mv = new Movements(bot)
    mv.canDig = true
    bot.pathfinder.setMovements(mv)
    say('drhonestoia online! Fale "drhonestoia, ..." ou "!..." para dar ordens.')

    timers.push(setInterval(() => { if (!busy && bot.food <= 14) eat() }, 5000))
    timers.push(setInterval(() => {
      if (busy) return
      const mob = bot.nearestEntity(e => e.type === 'hostile' && e.position.distanceTo(bot.entity.position) < 6)
      if (mob) runTask(id => kill('hostile', id))
    }, 1500))
  })

  bot.on('death', () => console.log('[bot] morreu, renascendo...'))
  bot.on('kicked', r => console.log('[bot] kick:', JSON.stringify(r)))
  bot.on('error', e => console.log('[bot] erro:', e.message))
  bot.on('end', reason => {
    console.log('[bot] desconectado:', reason, '- tentando de novo em 30s (servidor Aternos pode estar desligado)')
    timers.forEach(clearInterval)
    clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(start, 30000)
  })
}

start()
