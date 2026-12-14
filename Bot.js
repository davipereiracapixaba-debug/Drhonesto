const mineflayer = require('mineflayer')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')

const CONFIG = {
  host: 'redegamesmp.aternos.me',
  port: 56914,
  username: 'AmigoBot',        // nome do bot no jogo
  owner: 'original2010'       // SÓ este jogador manda no bot
}

process.on('uncaughtException', (e) => console.log('Erro:', e.message))
process.on('unhandledRejection', (e) => console.log('Erro:', e && e.message))

let reconectando = false

function iniciar() {
  reconectando = false
  console.log('Tentando entrar no servidor...')

  const bot = mineflayer.createBot({
    host: CONFIG.host,
    port: CONFIG.port,
    username: CONFIG.username
  })
  bot.loadPlugin(pathfinder)

  let atacando = null
  const dizer = (m) => bot.chat(m)

  function parar() {
    if (atacando) clearInterval(atacando)
    atacando = null
    if (bot.pathfinder) bot.pathfinder.setGoal(null)
    bot.clearControlStates()
  }

  bot.once('spawn', () => {
    bot.pathfinder.setMovements(new Movements(bot))
    console.log('Bot entrou no servidor!')
    dizer('Cheguei! Digite !ajuda')
  })

  async function comando(user, msg) {
    if (user.toLowerCase() !== CONFIG.owner.toLowerCase()) return
    const args = msg.trim().split(' ')
    const cmd = args[0].toLowerCase()
    const jogador = bot.players[user]

    try {
      switch (cmd) {
        case '!ajuda':
          dizer('!vem !segue !para !pula !atacar !dormir !inv !pos !fala texto')
          break
        case '!vem':
          if (!jogador || !jogador.entity) return dizer('Não te vejo, chega mais perto')
          parar()
          bot.pathfinder.setGoal(new goals.GoalNear(
            jogador.entity.position.x, jogador.entity.position.y, jogador.entity.position.z, 1))
          break
        case '!segue':
          if (!jogador || !jogador.entity) return dizer('Não te vejo, chega mais perto')
          parar()
          bot.pathfinder.setGoal(new goals.GoalFollow(jogador.entity, 2), true)
          dizer('Te seguindo!')
          break
        case '!para':
          parar()
          dizer('Parei.')
          break
        case '!pula':
          bot.setControlState('jump', true)
          setTimeout(() => bot.setControlState('jump', false), 400)
          break
        case '!atacar': {
          const alvo = bot.nearestEntity(e =>
            e.type === 'hostile' && e.position.distanceTo(bot.entity.position) < 20)
          if (!alvo) return dizer('Nenhum monstro por perto.')
          parar()
          bot.pathfinder.setGoal(new goals.GoalFollow(alvo, 2), true)
          atacando = setInterval(() => {
            if (!alvo.isValid) { parar(); return dizer('Acabou!') }
            if (bot.entity.position.distanceTo(alvo.position) < 3.5) {
              bot.lookAt(alvo.position.offset(0, alvo.height * 0.8, 0))
              bot.attack(alvo)
            }
          }, 600)
          break
        }
        case '!dormir': {
          const cama = bot.findBlock({ matching: (b) => b.name.endsWith('_bed'), maxDistance: 32 })
          if (!cama) return dizer('Não achei cama.')
          await bot.pathfinder.goto(new goals.GoalNear(cama.position.x, cama.position.y, cama.position.z, 1))
          await bot.sleep(cama)
          dizer('Zzz...')
          break
        }
        case '!inv': {
          const itens = bot.inventory.items().map(i => `${i.count}x ${i.name}`).join(', ')
          dizer(itens || 'Inventário vazio.')
          break
        }
        case '!pos': {
          const p = bot.entity.position
          dizer(`Estou em ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`)
          break
        }
        case '!fala':
          dizer(args.slice(1).join(' '))
          break
      }
    } catch (e) {
      console.log('Erro no comando:', e.message)
      dizer('Não consegui fazer isso.')
    }
  }

  bot.on('chat', (user, msg) => { if (user !== bot.username) comando(user, msg) })
  bot.on('whisper', (user, msg) => { if (user !== bot.username) comando(user, msg) })

  bot.on('kicked', (r) => console.log('Expulso:', JSON.stringify(r)))
  bot.on('error', (e) => console.log('Erro:', e.message))
  bot.on('end', () => {
    if (reconectando) return
    reconectando = true
    console.log('Desconectado. Tentando de novo em 20s...')
    setTimeout(iniciar, 20000)
  })
}

iniciar()
