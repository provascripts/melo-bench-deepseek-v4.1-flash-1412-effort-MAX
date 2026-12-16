# Melo — laboratorio di fisica botanica

Simulazione interattiva nel browser di un melo governato da un motore fisico 2D: puoi scuoterlo, colpirlo con mele o palle di legno e farci atterrare corvi e scoiattoli. Il progetto non ha dipendenze esterne e funziona offline.

![Il laboratorio Melo su desktop](docs/preview-desktop.png)

## Avvio

Serve Node.js 18 o successivo.

```bash
npm start
```

Apri <http://127.0.0.1:4173>. Per usare un'altra porta: `PORT=5000 npm start` (PowerShell: `$env:PORT=5000; npm start`).

Verifica del motore fisico:

```bash
npm test
```

## Come si usa

| Azione | Mouse o tocco | Tastiera |
| --- | --- | --- |
| Scuotere | Trascina sui rami; un clic o una pressione breve dà una scossa; tenendo premuto la scossa si ripete | `Spazio` |
| Lanciare una mela | Scegli **Mela** e tocca un punto della chioma | `2` |
| Lanciare una palla di legno | Scegli **Palla** e tocca il bersaglio | `3` |
| Far atterrare un corvo | Scegli **Corvo** e indica un ramo | `4` |
| Far salire uno scoiattolo | Scegli **Scoiattolo** e indica un ramo: parte da terra, sale sul tronco e cammina fino al ramo | `5` |
| Tornare a scuotere | **Scuoti** | `1` |
| Mostrare la mappa dei carichi | **Vista fisica** | `V` |
| Aprire o chiudere il quaderno | **Quaderno**; su schermi stretti diventa un pannello sovrapposto | `Q`, `Esc` per chiuderlo |
| Mettere in pausa | Pulsante pausa; un clic sul melo riprende la simulazione | `P` |
| Ricominciare | Pulsante di ripristino o logo | `R` |

Nella vista fisica i rami sono colorati dalla sollecitazione, i cerchi chiari sono le masse dei nodi e le frecce mostrano le velocità. Il mirino mostra la traiettoria prevista di mela o palla, con il punto di impatto.

Il **Quaderno di campo** mostra in tempo reale:

- **Deformazione**: massimo scostamento di un nodo dalla posizione di riposo, in centimetri.
- **Tensione**: massima sollecitazione assiale tra i segmenti del legno, in kPa.
- **Mele sui rami**: mele ancora attaccate sul totale; sotto, quante sono cadute e la massa ancora sui rami.
- **Animali sul legno**: numero e carico extra; gli esemplari in volo o in salita sono indicati come in arrivo.
- **Oscillazione della chioma**: grafico degli ultimi 6 secondi e frequenza stimata dagli attraversamenti dello zero dello spostamento del tronco.
- **Forze in gioco**: gravità (1,6–18 m/s²), elasticità (0,55×–1,55×) e brezza (0–100%), con ripristino dei valori iniziali. Ogni regolazione agisce subito sulla simulazione in corso.

Gli animali sono limitati a quattro esemplari attivi contemporaneamente; quando uno lascia il ramo il posto si libera.

## Cosa c'è sotto

- **Albero**: 109 nodi e 109 segmenti. Il tronco è una catena di sei segmenti; cinque branche principali nascono da nodi diversi del tronco e si dividono in rami secondari e rametti. Ogni segmento unisce una molla assiale e una flessionale, con massa, smorzamento e rigidezza propri. La radice è fissa.
- **Fogliame**: 209 ciuffi per 927 foglie. Ogni ciuffo è uno smorzatore-pendolo leggero agganciato al proprio ramo: aggiunge massa e inerzia, riceve le sollecitazioni e viene eccitato da scosse e impatti.
- **Mele**: 14 frutti, ciascuno con massa, raggio e uno stelo modellato come molla in trazione con smorzamento. Lo stelo cede solo oltre la propria forza di rottura e scarica sul ramo la reazione opposta. Una mela colpita direttamente si stacca; una mela caduta rotola, rimbalza e si ferma sull'erba.
- **Oggetti**: mela (0,2 kg) e palla di legno (2,4 kg) seguono una parabola, hanno diametro e rimbalzo propri e collidono con tronco, rami, mele e suolo. L'urto con il legno trasferisce impulso ai nodi, fa vibrare i ciuffi di foglie e genera una scossa locale; le schegge di legno e le foglie staccate sono particelle puramente visive.
- **Animali**: il corvo pesa 0,9 kg e lo scoiattolo 1,25 kg. Il corvo plana sul ramo, vi cammina e lo lascia dopo un soggiorno; una scossa o un proiettile che gli passa vicino lo mette in fuga. Lo scoiattolo parte dal prato, sale lungo il tronco e raggiunge il ramo. Finché sono sul legno il loro peso grava sui nodi del ramo e, durante la salita, sui nodi del percorso.
- **Integrazione**: passi fissi a 600 Hz, integratore semi-implicito di Euler, forze di richiamo e smorzamento per unità di tempo. Il passo è limitato dal tempo reale per restare stabile dopo un'interruzione della scheda.
- **Eventi**: il diario e gli annunci per screen reader derivano dagli eventi reali del motore (rottura di uno stelo, urto, atterraggio, arrivo sul ramo).

### Struttura

| File | Ruolo |
| --- | --- |
| `js/physics.js` | Motore `OrchardSim`: dati, invarianti e modello fisico; nessuna dipendenza dal DOM. |
| `js/renderer.js` | Disegno Canvas 2D: paesaggio, albero, foglie, mele, animali, particelle, vista fisica e mirino. |
| `js/app.js` | Ingressi, strumenti, collegamento tra motore, renderer, pannello, grafico e diario. |
| `index.html`, `css/style.css` | Struttura accessibile e presentazione responsive. |
| `server.mjs` | Server statico minimo su `127.0.0.1` per l'uso locale. |
| `tests/physics.test.js` | 12 prove automatiche con riferimento analitico o semplice. |

### Limiti dichiarati

Il modello è bidimensionale e lavora nel piano verticale del disegno. Non prevede la rottura dei rami, l'urto degli animali durante il volo, l'urto diretto dei proiettili contro gli animali, l'ostruzione tra foglie o il rotolamento fuori piano. Le foglie e i frammenti di corteccia non sono corpi rigidi completi: aggiungono massa e inerzia al ramo e hanno una propria risposta visiva. I parametri sono tarati per una resa leggibile e stabile, non per riprodurre una specie botanica specifica.
