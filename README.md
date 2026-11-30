# Persono Noite

App web (HTML, CSS e JS puro, sem build) que grava uma noite inteira de movimento do sensor Persono colocado no travesseiro, guardando 1 ponto por minuto: atividade média em mg, número de amostras e orientação média (x, y, z em g).

O app só lê o sensor (relógio `03`, info `05` e memória `40 00`). Nunca envia comandos de configuração (6x/7x) nem mexe no serviço de OTA.

## Como usar à noite

1. Celular **na tomada**, ao lado da cama. No Android, Chrome. No iPhone, o app **Bluefy** (o Safari não tem Web Bluetooth).
2. Desligue o Bluetooth de outros aparelhos que já usaram o sensor: ele aceita uma conexão por vez.
3. Mexa no sensor para acordá-lo e toque em **Começar a noite**. Escolha o `Persono-XXXXXX` na lista.
4. Ponha o sensor no travesseiro e deixe a tela aberta. A tela fica escura e acesa (Wake Lock); "Escurecer mais" deixa quase preta.
5. O app baixa a memória a cada 10 minutos sem desconectar. Se a conexão cair, tenta reconectar sozinho e baixa assim que volta. Se não voltar, mexa no sensor ou toque em "Escolher o sensor de novo".
6. De manhã, toque em **Encerrar noite**: o app baixa uma última vez e mostra o gráfico, o resumo e os botões de exportar (CSV por minuto e JSON com os pacotes brutos em hex).

Se a página recarregar no meio da noite, os dados continuam salvos (IndexedDB) e a tela inicial oferece **Retomar a gravação**.

Atenção: a memória do sensor guarda só os últimos 20 a 25 minutos. Ficar mais que isso sem baixar (conexão caída, celular sem bateria) vira lacuna no gráfico, que aparece hachurada. Minuto sem dado nunca vira zero.

## Modo simulado

Sem hardware: abra com `?mock=1`.

- `?mock=1&vel=60`: relógio acelerado (1 s real = 1 min), uma noite em poucos minutos.
- `?mock=1&vel=60&queda=1`: derruba a conexão a cada ~47 min simulados para testar a reconexão.

## Rodar local e testar

```sh
python3 -m http.server 8080      # abre http://localhost:8080/?mock=1&vel=60
node --test                      # testes do decodificador, ordem circular, minutos e gravador
node tools/gerar-icones.mjs      # refaz os ícones PNG
```

O `localhost` conta como contexto seguro, então o Web Bluetooth funciona no Chrome do computador. No celular é preciso HTTPS.

## Publicar (precisa de HTTPS)

Qualquer hospedagem estática com HTTPS serve. No GitHub Pages:

1. Suba o repositório para o GitHub.
2. Em Settings, Pages, escolha "Deploy from a branch", branch `main`, pasta `/ (root)`.
3. Abra `https://<usuario>.github.io/persono-noite/` no Chrome do Android e use "Adicionar à tela inicial" (o `manifest.webmanifest` deixa instalar).

## Como o processamento funciona

- `js/decode.js`: amostras xyz em int8 (~64 por g) e marcadores; `58 00` é tratado como 1 por segundo.
- `js/ring.js`: cada download traz a memória inteira. Pacote novo = endereço com crc diferente do último visto. O trecho novo é a volta menos o maior trecho de não novos, e termina onde o sensor está escrevendo. Primeiro download (ou pausa longa, quando tudo mudou) usa o começo do trecho novo do download seguinte para achar o fim.
- `js/night.js`: o fim de cada trecho é ancorado no relógio do sensor lido logo antes do download e o tempo anda para trás pelos marcadores (ou pela taxa dos Ajustes, 25 Hz por padrão). Depois agrega por minuto.
- A série é recalculada dos pacotes brutos a cada download, e dá para recalcular uma noite salva com outros ajustes.

## Hipóteses ainda não confirmadas com o sensor real

- `58 00` ser exatamente 1 por segundo e a taxa ser 25 Hz (os detalhes técnicos do resultado mostram a mediana de amostras entre marcadores, para conferir).
- O download devolver sempre a memória inteira, com offsets estáveis por endereço.
- O endereço em que o sensor está escrevendo ter enchimento (0xff ou 0x00) no fim. Sem isso, o primeiro download sozinho cai na ordem crescente de endereço, e um pacote completado depois pode repetir alguns segundos.
- Registros não serem quebrados entre dois pacotes (a decodificação é feita pacote a pacote, como no app de referência).
- O último byte da info `05` ser a bateria em %.
- `device.gatt.connect()` conseguir reconectar sem gesto enquanto o sensor está parado: ele só anuncia quando acordado por movimento.
