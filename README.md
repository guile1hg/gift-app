# GIFT: mínimo produto viável (MVP)

Aplicativo web progressivo (PWA) que registra uma atividade física com o GPS do celular, mostra o trajeto em um mapa e salva os dados no próprio aparelho. Evolução do mockup navegável GIFT, desenvolvido no TCC "Avaliação heurística de usabilidade em aplicativos de atividade física" (Guilherme Heinen Gehelen, Sistemas de Informação, UNIAVAN, 2026).

## O que funciona

- Registro real da atividade: iniciar, pausar, retomar e finalizar.
- GPS do navegador (`navigator.geolocation.watchPosition`) com filtro de precisão (descarta leituras piores que 35 m) e de saltos impossíveis.
- Distância pela fórmula de Haversine, tempo, ritmo médio e estimativa de calorias.
- Mapa com o trajeto desenhado em tempo real (Leaflet + OpenStreetMap, sem chave de API), no lugar do gráfico do mockup.
- Confirmação antes de encerrar e opção de descartar a atividade.
- Resumo da atividade com o mapa do percurso, início (verde) e fim (vermelho).
- Armazenamento local no aparelho com IndexedDB: histórico, distância da semana, meta semanal, sequência de dias, pontos, níveis e insígnias calculados a partir dos dados reais.
- Recuperação de atividade não finalizada (o andamento é salvo a cada 5 segundos).
- Alertas por voz (início, pausa, retomada, cada quilômetro e fim).
- Tela mantida acesa durante a atividade (Wake Lock API).
- Consentimento antes de usar a localização e botão "Apagar meus dados" no Perfil.
- Troca de unidade entre km e milhas.
- Instalável na tela inicial (manifest e service worker).

## Arquivos

| Arquivo | Função |
|---|---|
| `index.html` | Estrutura das telas (Início, Atividade, Conquistas, Perfil) |
| `style.css` | Visual, baseado no mockup GIFT |
| `app.js` | Lógica: GPS, mapa, cálculo, banco de dados local, gamificação |
| `manifest.json`, `icon-192.png`, `icon-512.png` | Instalação como aplicativo |
| `sw.js` | Service worker (abre as telas sem internet) |

## Como executar

O GPS do navegador só funciona em HTTPS. Basta publicar a pasta em qualquer hospedagem estática com HTTPS (GitHub Pages, Netlify, Vercel) e abrir o link no Chrome do celular. Não há etapa de compilação nem dependências para instalar.

Para testar no computador: `python -m http.server` na pasta e abrir `http://localhost:8000`. No Chrome, a localização pode ser simulada em Ferramentas do desenvolvedor > Sensors.

## Limitações conhecidas

- Como todo aplicativo web, o registro para se a tela for bloqueada ou se outro aplicativo for aberto. O app mantém a tela acesa durante a atividade.
- O ranking da tela Conquistas usa participantes fictícios, pois um ranking real exige servidor e vários usuários.
- Os dados ficam apenas no aparelho e no navegador usados; não há sincronização entre dispositivos.
- O mapa precisa de internet para carregar; o GPS e o registro funcionam sem internet.

## Privacidade (LGPD)

A localização é usada somente durante a atividade e após o consentimento do usuário. Os dados não são enviados a nenhum servidor e podem ser apagados a qualquer momento pelo Perfil.
