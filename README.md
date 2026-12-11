# drhonestoia – bot de Minecraft com IA

Comandos no chat (só donos listados em OWNERS): `drhonestoia, pega 20 madeira` ou `!me segue`.
Fale "para" para interromper.

## Rodar local
npm install && cp .env.example .env  (edite o .env)  && npm start

## GitHub Actions
Settings > Secrets and variables > Actions > New secret:
- OWNERS = seu nick
- ANTHROPIC_API_KEY = sua chave
Depois Actions > "Rodar drhonestoia" > Run workflow.
