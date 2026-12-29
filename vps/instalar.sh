#!/bin/bash
# Instala ou atualiza o david the studio numa VPS Ubuntu 24.04, como espaço de trabalho de uma pessoa:
# o daemon roda direto na máquina (sem containers), como o usuário "studio", atrás de um Cloudflare Tunnel.
# Nenhuma porta fica aberta para a internet além do SSH.
#
# Uso, de dentro do repositório clonado na VPS:
#   sudo vps/instalar.sh --endereco studio.seudominio.com --cloudflare <token do túnel> [--vpn perfil.ovpn]
# Com --vpn, pergunta usuário e senha da VPN (ou lê VPN_USUARIO e VPN_SENHA do ambiente).
# Rodar de novo atualiza: recompila a tela, reinstala dependências e reinicia o studio.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=$(pwd)

ENDERECO="" CLOUDFLARE="" VPN=""
while [ $# -gt 0 ]; do
  case "$1" in
    --endereco) ENDERECO="$2"; shift 2 ;;
    --cloudflare) CLOUDFLARE="$2"; shift 2 ;;
    --vpn) VPN="$2"; shift 2 ;;
    *) echo "Opção desconhecida: $1"; exit 1 ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "Rode com sudo."; exit 1; }
[ -f /etc/studio.env ] || [ -n "$ENDERECO" ] || { echo "Na primeira vez, informe --endereco studio.seudominio.com"; exit 1; }

U=studio
CASA=/home/$U
DADOS=$CASA/.studio
export DEBIAN_FRONTEND=noninteractive
# Tudo vai para o log; se algo falhar, o fim dele aparece na tela.
LOG=/var/log/studio-instalar.log
: > "$LOG"
trap 'echo; echo "Falhou. Fim do log ($LOG):"; tail -25 "$LOG"' ERR
como() { sudo -u $U -H bash -lc "$*"; }

echo "== Pacotes do sistema"
apt-get update -qq
apt-get install -y -qq git curl ca-certificates build-essential cmake python3 unzip sqlite3 ufw fail2ban unattended-upgrades \
  libreoffice-core libreoffice-writer libreoffice-calc libreoffice-impress --no-install-recommends >>"$LOG" 2>&1
if ! command -v node >>"$LOG" 2>&1 || [ "$(node -v | cut -c2- | cut -d. -f1)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >>"$LOG" 2>&1
  apt-get install -y -qq nodejs >>"$LOG" 2>&1
fi
corepack enable
if ! command -v gh >>"$LOG" 2>&1; then
  curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list
  apt-get update -qq && apt-get install -y -qq gh >>"$LOG" 2>&1
fi

echo "== Usuário $U"
id $U >>"$LOG" 2>&1 || useradd -m -s /bin/bash $U
# O repositório é do usuário do studio: o daemon grava a tela compilada e as dependências nele.
chown -R $U:$U "$REPO"
install -d -o $U -g $U -m 700 "$DADOS"

echo "== Claude Code"
como 'command -v claude || curl -fsSL https://claude.ai/install.sh | bash' >>"$LOG" 2>&1
grep -q '.local/bin' $CASA/.profile || echo 'export PATH="$HOME/.local/bin:$PATH"' >> $CASA/.profile

echo "== Dependências e tela"
como "cd '$REPO' && corepack install && pnpm install --frozen-lockfile && pnpm --filter ui build" >>"$LOG" 2>&1

echo "== Navegador (Chromium sem janela)"
como "cd '$REPO/daemon' && npx playwright-core install chromium-headless-shell" >>"$LOG" 2>&1
(cd "$REPO/daemon" && npx playwright-core install-deps chromium-headless-shell >>"$LOG" 2>&1)

echo "== Microfone (Whisper)"
VOZ=$DADOS/voz
if [ ! -x $VOZ/voz ] || [ "$REPO/daemon/native/voz.cpp" -nt $VOZ/voz ]; then
  W=/opt/whisper.cpp
  [ -d $W ] || git clone -q --depth 1 --branch b5907 https://github.com/ggml-org/whisper.cpp $W
  cmake -S $W -B $W/build -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_EXAMPLES=OFF -DWHISPER_BUILD_TESTS=OFF -DCMAKE_BUILD_TYPE=Release >>"$LOG" 2>&1
  cmake --build $W/build -j --target whisper >>"$LOG" 2>&1
  install -d -o $U -g $U $VOZ
  g++ -O2 -std=c++17 "$REPO/daemon/native/voz.cpp" -I$W/include -I$W/ggml/include -o $VOZ/voz \
    $(find $W/build -name 'libwhisper.a') $(find $W/build -name 'libggml*.a' | sort -r) -fopenmp -lpthread
  chown $U:$U $VOZ/voz
fi
# O modelo (1,1 GB) o próprio studio baixa no primeiro uso do microfone, conferindo o hash; o detector de fala vem aqui.
[ -f $VOZ/silero.bin ] || como "curl -fsSL -o '$VOZ/silero.bin' https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin"
echo "29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf  $VOZ/silero.bin" | sha256sum -c --quiet

echo "== Serviço do studio"
if [ ! -f /etc/studio.env ]; then
  umask 077
  cat > /etc/studio.env <<EOF
STUDIO_HOST=127.0.0.1
STUDIO_PORT=4700
STUDIO_TRUST_PROXY=1
STUDIO_URL=https://$ENDERECO
STUDIO_UI_DIR=$REPO/ui/dist
STUDIO_SETUP_CODE=$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)
EOF
  umask 022
fi
cat > /etc/systemd/system/studio.service <<EOF
[Unit]
Description=david the studio
After=network-online.target
Wants=network-online.target

[Service]
User=$U
WorkingDirectory=$REPO/daemon
EnvironmentFile=/etc/studio.env
Environment=PATH=$CASA/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=$REPO/daemon/node_modules/.bin/tsx src/index.ts
Restart=always
RestartSec=3
# Os agentes mexem nos projetos da casa do usuário; o resto do sistema fica só leitura para eles.
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable studio >>"$LOG" 2>&1
systemctl restart studio

echo "== Cloudflare Tunnel"
if ! command -v cloudflared >>"$LOG" 2>&1; then
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
  apt-get update -qq && apt-get install -y -qq cloudflared >>"$LOG" 2>&1
fi
if [ -n "$CLOUDFLARE" ]; then
  cloudflared service uninstall >>"$LOG" 2>&1 || true
  cloudflared service install "$CLOUDFLARE" >>"$LOG" 2>&1
fi

if [ -n "$VPN" ]; then
  echo "== OpenVPN"
  apt-get install -y -qq openvpn openvpn-systemd-resolved >>"$LOG" 2>&1
  install -m 600 "$VPN" /etc/openvpn/client/trabalho.conf
  usuario="${VPN_USUARIO:-}" senha="${VPN_SENHA:-}"
  [ -n "$usuario" ] || read -rp "Usuário da VPN: " usuario
  [ -n "$senha" ] || { read -rsp "Senha da VPN: " senha; echo; }
  printf '%s\n%s\n' "$usuario" "$senha" > /etc/openvpn/client/trabalho.senha
  chmod 600 /etc/openvpn/client/trabalho.senha
  # O perfil do OpenVPN Connect pede usuário e senha na tela; aqui vêm do arquivo, e o DNS da empresa entra no resolved.
  sed -i '/^auth-user-pass/d; /^setenv opt block-outside-dns/d' /etc/openvpn/client/trabalho.conf
  cat >> /etc/openvpn/client/trabalho.conf <<'EOF'
auth-user-pass /etc/openvpn/client/trabalho.senha
script-security 2
up /etc/openvpn/update-systemd-resolved
down /etc/openvpn/update-systemd-resolved
down-pre
EOF
  systemctl enable --now openvpn-client@trabalho >>"$LOG" 2>&1
  systemctl restart openvpn-client@trabalho
fi

echo "== Proteção da máquina"
ufw default deny incoming >>"$LOG" 2>&1
ufw default allow outgoing >>"$LOG" 2>&1
ufw allow OpenSSH >>"$LOG" 2>&1
ufw --force enable >>"$LOG" 2>&1
# Só desliga a senha no SSH se já houver uma chave; senão a pessoa ficaria trancada do lado de fora.
if ls /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys 2>/dev/null | xargs -r grep -lq '^ssh-'; then
  cat > /etc/ssh/sshd_config.d/10-studio.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
  systemctl reload ssh
fi
systemctl enable --now fail2ban >>"$LOG" 2>&1
echo 'APT::Periodic::Update-Package-Lists "1"; APT::Periodic::Unattended-Upgrade "1";' > /etc/apt/apt.conf.d/20auto-upgrades

echo "== Esperando o studio responder"
for i in $(seq 1 60); do
  curl -fs http://127.0.0.1:4700/api/health >>"$LOG" 2>&1 && break
  sleep 2
done
curl -fs http://127.0.0.1:4700/api/health >>"$LOG" 2>&1 || { echo "O studio não respondeu. Veja: journalctl -u studio -n 80"; exit 1; }

echo
echo "Pronto: $(sed -n 's/^STUDIO_URL=//p' /etc/studio.env)"
echo "Código do primeiro acesso: $(sed -n 's/^STUDIO_SETUP_CODE=//p' /etc/studio.env)"
echo "Guarde junto dos backups ($DADOS/backups) a chave $DADOS/master.key: sem ela os segredos do banco não abrem."
