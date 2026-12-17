'use strict';

const $ = id => document.getElementById(id);
const edition = $('edition');
const sound = $('sound');
const status = $('status');
const demo = $('demo');
const keys = $('keys');
const banks = new Map();
const buffers = new Map();
const active = new Map();
const midiStatus = $('midi');
let bank, audio, master, mixer, midi, input, preferredInput;
const mixLevels = {melody:100, style:100, demo:100};
let octave = 4;
let selection = 0;

async function startAudio() {
  if (!audio) {
    audio = new AudioContext();
    master = audio.createGain();
    master.gain.value = .62;
    master.connect(audio.destination);
    mixer = {melody:audio.createGain(), style:audio.createGain(), demo:audio.createGain()};
    for (const bus of Object.values(mixer)) bus.connect(master);
    audio.createMediaElementSource(demo).connect(mixer.demo);
    volumes(true);
  }
  if (audio.state !== 'running') await audio.resume();
}

function volumes(initial = false) {
  if (!mixer) return;
  for (const [name, bus] of Object.entries(mixer)) {
    const gain = mixLevels[name] / 100;
    if (initial) bus.gain.value = gain;
    else bus.gain.setTargetAtTime(gain, audio.currentTime, .02);
  }
}
for (const name of ['melody','style','demo']) {
  $('vol-' + name).addEventListener('input', event => {
    const value = Number(event.target.value);
    mixLevels[name] = value;
    $('vol-' + name + '-value').textContent = value + '%';
    volumes();
  });
}

function release(id) {
  const voice = active.get(id);
  if (!voice) return;
  active.delete(id);
  voice.key?.classList.remove('playing');
  const end = audio.currentTime + .13;
  voice.gain.gain.setTargetAtTime(0, audio.currentTime, .02);
  voice.node.stop(end);
}

function releaseAll() {
  for (const id of active.keys()) release(id);
}

function getSample(note, program, drum) {
  const anchor = bank.anchors.reduce((best, candidate) =>
    Math.abs(note - candidate) < Math.abs(note - best) ? candidate : best);
  const sample = drum ? (bank.samples['d' + note] ? 'd' + note : 'd36') : 'p' + program + '_' + anchor;
  if (!buffers.has(sample)) {
    const bytes = atob(bank.samples[sample]);
    const buffer = audio.createBuffer(1, bytes.length, bank.rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bytes.length; i++) {
      const n = ~bytes.charCodeAt(i) & 255;
      const magnitude = ((((n & 15) << 3) + 132) << ((n >> 4) & 7)) - 132;
      data[i] = (n & 128 ? -magnitude : magnitude) / 32768;
    }
    buffers.set(sample, buffer);
  }
  return {buffer: buffers.get(sample), rate: drum ? 1 : 2 ** ((note - anchor) / 12)};
}

function noteOn(id, note, velocity, key) {
  if (!bank || !audio) return;
  release(id);
  const {buffer, rate} = getSample(note, Number(sound.value), false);
  const node = audio.createBufferSource();
  const gain = audio.createGain();
  node.buffer = buffer;
  gain.gain.value = velocity / 127;
  node.playbackRate.value = rate;
  node.loop = buffer.duration > .55;
  node.loopStart = .20;
  node.loopEnd = .55;
  node.connect(gain).connect(mixer.melody);
  const voice = {node, gain, key};
  active.set(id, voice);
  key?.classList.add('playing');
  node.onended = () => {
    node.disconnect();
    gain.disconnect();
    if (active.get(id) !== voice) return;
    active.delete(id);
    key?.classList.remove('playing');
  };
  node.start();
}

const notes = [
  ['Do', 0, 1], ['Do♯', 1, 2], ['Re', 2, 3], ['Re♯', 3, 4], ['Mi', 4, 5],
  ['Fa', 5, 7], ['Fa♯', 6, 8], ['Sol', 7, 9], ['Sol♯', 8, 10], ['La', 9, 11],
  ['La♯', 10, 12], ['Si', 11, 13], ['Do', 12, 15]
];
for (const [label, offset, col] of notes) {
  const key = document.createElement('button');
  key.type = 'button';
  key.textContent = label;
  key.className = 'key ' + (label.endsWith('♯') ? 'black' : 'white');
  key.style.gridColumn = col + ' / span 2';
  key.disabled = true;
  key.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    key.setPointerCapture(event.pointerId);
    startAudio().catch(() => { status.textContent = 'Toca otra vez para activar el sonido.'; });
    noteOn('touch' + event.pointerId, (octave + 1) * 12 + offset, 95, key);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    key.addEventListener(type, event => release('touch' + event.pointerId));
  }
  key.addEventListener('click', event => {
    if (event.detail) return;
    startAudio().catch(() => { status.textContent = 'Toca otra vez para activar el sonido.'; });
    noteOn('key' + offset, (octave + 1) * 12 + offset, 95, key);
    const voice = active.get('key' + offset);
    setTimeout(() => {
      if (active.get('key' + offset) === voice) release('key' + offset);
    }, 350);
  });
  keys.append(key);
}

function stopDemo() {
  demo.pause();
  demo.removeAttribute('src');
  demo.load();
}

async function changeEdition() {
  const chosen = edition.value;
  const request = ++selection;
  releaseAll();
  stopDemo();
  stopStyle();
  bank = undefined;
  stylePlay.disabled = true;
  style.disabled = true;
  buffers.clear();
  sound.disabled = true;
  for (const key of keys.children) key.disabled = true;
  status.textContent = 'Cargando sonidos…';
  try {
    let next = banks.get(chosen);
    if (!next) {
      const response = await fetch(chosen + '.json');
      if (!response.ok) throw new Error('Banco no disponible');
      next = await response.json();
      banks.set(chosen, next);
    }
    if (selection !== request) return;
    bank = next;
    sound.replaceChildren(...bank.names.map((name, i) => new Option(name, String(i))));
    sound.value = chosen === 'boom-bap' ? '4' : '0';
    if (chosen === 'orquesta') sound.value = '49';
    sound.disabled = false;
    populateStyles();
    for (const key of keys.children) key.disabled = false;
    status.textContent = 'Toca una tecla para empezar.';
  } catch {
    if (selection !== request) return;
    status.textContent = 'No se pudieron cargar los sonidos. Recarga la página para volver a intentar.';
  }
}

function onMidiMessage(event) {
  const [command, key, velocity] = event.data;
  if (velocity === undefined) return;
  const type = command & 0xf0;
  const channel = command & 15;
  const id = 'midi' + (channel * 128 + key);
  if (type === 0x90 && velocity) noteOn(id, key, velocity);
  if (type === 0x80 || (type === 0x90 && !velocity)) release(id);
  if (type === 0xb0 && (key === 120 || key === 123)) {
    for (let note = 0; note < 128; note++) release('midi' + (channel * 128 + note));
  }
}

function updateInputs() {
  const inputs = [...midi.inputs.values()].filter(port => port.state === 'connected');
  const arturia = inputs.find(port => /arturia|minilab|keylab|keystep/i.test(port.name || '') &&
    !/daw|mcu|mackie/i.test(port.name || ''));
  const next = inputs.find(port => port.id === preferredInput) || arturia || inputs[0];
  const picker = $('input');
  picker.replaceChildren(...(inputs.length
    ? inputs.map(port => new Option(port.name || 'Entrada MIDI', port.id))
    : [new Option('Sin conectar', '')]));
  picker.disabled = !next;
  if (input !== next) {
    input?.removeEventListener('midimessage', onMidiMessage);
    for (const id of active.keys()) if (id.startsWith('midi')) release(id);
    input = next;
    input?.addEventListener('midimessage', onMidiMessage);
  }
  if (input) picker.value = input.id;
  midiStatus.textContent = input ? 'Conectado: ' + (input.name || 'teclado MIDI') : 'Conecta el Arturia por USB.';
}

$('connect').addEventListener('click', async () => {
  if (!navigator.requestMIDIAccess) {
    midiStatus.textContent = 'MIDI no está disponible en este navegador.';
    return;
  }
  $('connect').disabled = true;
  try {
    await startAudio();
    if (!midi) {
      midi = await navigator.requestMIDIAccess({sysex:false});
      midi.addEventListener('statechange', updateInputs);
    }
    updateInputs();
  } catch {
    midiStatus.textContent = 'No se pudo conectar. Revisa el cable USB y el permiso MIDI de Chrome.';
  } finally {
    $('connect').disabled = false;
  }
});
$('input').addEventListener('change', () => {
  preferredInput = $('input').value;
  updateInputs();
});
for (const [id, delta] of [['up', 1], ['down', -1]]) {
  $(id).addEventListener('click', () => {
    octave = Math.max(2, Math.min(7, octave + delta));
    $('octave').textContent = 'Octava ' + octave;
  });
}
for (const button of document.querySelectorAll('[data-part]')) {
  button.addEventListener('click', async () => {
    const part = button.dataset.part;
    stopStyle();
    demo.src = edition.value + '-' + part + '.wav';
    try {
      await startAudio();
      await demo.play();
      status.textContent = 'Sonando parte ' + part.toUpperCase();
    } catch (error) {
      if (error.name !== 'AbortError') status.textContent = 'No se pudo reproducir la parte.';
    }
  });
}
demo.addEventListener('ended', () => { status.textContent = 'Toca una tecla para empezar.'; });
$('stop').addEventListener('click', () => {
  stopDemo();
  stopStyle();
  releaseAll();
  if (bank) status.textContent = 'Reproducción detenida.';
});
edition.addEventListener('change', changeEdition);
sound.addEventListener('change', releaseAll);
window.addEventListener('blur', releaseAll);

const style = $('style');
const stylePlay = $('style-play');
const styleStatus = $('style-status');
const patterns = {
  'boom-bap': [
    {name:'Boom Bap clásico', bpm:85, meter:4, swing:.13, kick:[0,1.5,2.5,3.5], snare:[1,3], hat:.5, chords:[57,53,60,55]},
    {name:'Boom Bap cinematográfico', bpm:85, meter:4, swing:.09, kick:[0,1.75,2.5], snare:[1,3], hat:.5, chords:[57,55,53,52]},
    {name:'Hip-hop lento', bpm:76, meter:4, swing:.18, kick:[0,.75,2,2.75], snare:[1,3], hat:.5, chords:[57,60,55,53]},
    {name:'R&B suave', bpm:92, meter:4, swing:.14, kick:[0,1.5,2,3.5], snare:[1,3], hat:.5, chords:[57,53,55,60]}
  ],
  orquesta: [
    {name:'Épica orquestal', bpm:118, meter:4, kick:[0,2,3.5], snare:[1.5,3], hat:2, chords:[57,53,60,55]},
    {name:'Balada de cine', bpm:72, meter:4, kick:[0,2], snare:[3], hat:1, chords:[57,60,53,55]},
    {name:'Vals orquestal', bpm:112, meter:3, kick:[0], snare:[], hat:1, chords:[57,52,55,57]},
    {name:'Marcha de aventura', bpm:108, meter:4, kick:[0,2], snare:[1,1.5,3,3.5], hat:1, chords:[57,55,53,52]}
  ]
};
let styleSource, styleRequest = 0, imported;

function populateStyles() {
  const presets = patterns[edition.value].map(({name}, i) => new Option(name, String(i)));
  if (imported) presets.push(new Option(imported.name, 'imported'));
  style.replaceChildren(...presets);
  style.disabled = stylePlay.disabled = false;
}

function stopStyle() {
  styleRequest++;
  if (styleSource) {
    styleSource.stop();
    styleSource = undefined;
  }
  stylePlay.textContent = 'Iniciar estilo';
  stylePlay.setAttribute('aria-pressed', 'false');
  styleStatus.textContent = 'Elige un estilo y toca encima.';
}

function makePattern(spec) {
  const {bpm, meter, kick, snare, hat, chords, swing = 0} = spec;
  const orchestral = edition.value === 'orquesta';
  const unit = 60 / bpm;
  const notes = [];
  for (const [bar, root] of chords.entries()) {
    const beat = bar * meter;
    const add = (step, key, velocity, duration, program, drum = false) => {
      notes.push({time:(beat + step) * unit, key, velocity, length:duration * unit, program, drum});
    };
    for (const step of kick) add(step, orchestral ? 48 : 36, 100, .55, 0, true);
    for (const step of snare) add(step, orchestral ? 38 : 40, 76, .35, 0, true);
    for (let step = 0; step < meter; step += hat) {
      add(step + (step % 1 ? swing : 0), orchestral ? 51 : 42, step % 1 ? 34 : 51, .28, 0, true);
    }
    const third = [57,52].includes(root) ? 3 : 4;
    add(0, root - 24, 81, meter === 3 ? 1 : 1.5, orchestral ? 18 : 33);
    if (meter !== 3) add(2.5, root - 17, 74, 1, orchestral ? 18 : 33);
    const chordHits = meter === 3 ? [1,2] : orchestral ? [0] : [.5,2.5];
    for (const step of chordHits) {
      for (const interval of [0,third,7]) {
        add(step, root + interval, 57, orchestral && meter !== 3 ? meter - .1 : .65, orchestral ? 24 : 4);
      }
    }
  }
  return {notes, duration:chords.length * meter * unit};
}

async function renderStyle({notes, duration}) {
  const rate = 22050;
  const offline = new OfflineAudioContext(1, Math.ceil(duration * rate), rate);
  const mix = offline.createGain();
  mix.gain.value = .63;
  mix.connect(offline.destination);
  for (const {time, key, velocity, length, program, drum} of notes) {
    const {buffer, rate: speed} = getSample(key, program, drum);
    const node = offline.createBufferSource();
    const gain = offline.createGain();
    const end = Math.min(duration, time + length);
    if (end <= time) continue;
    const level = Math.min(1, velocity / 127) * (drum ? .69 : .48);
    node.buffer = buffer;
    node.playbackRate.value = speed;
    if (!drum && buffer.duration > .55 && length > .55 / speed) {
      node.loop = true;
      node.loopStart = .20;
      node.loopEnd = .55;
    }
    gain.gain.setValueAtTime(level, time);
    gain.gain.setValueAtTime(level, Math.max(time, end - .04));
    gain.gain.linearRampToValueAtTime(0, end);
    node.connect(gain).connect(mix);
    node.start(time);
    node.stop(end);
  }
  return offline.startRendering();
}

stylePlay.addEventListener('click', async () => {
  if (stylePlay.getAttribute('aria-pressed') === 'true') {
    stopStyle();
    return;
  }
  if (!bank) return;
  const request = ++styleRequest;
  stylePlay.setAttribute('aria-pressed', 'true');
  stylePlay.textContent = 'Parar estilo';
  styleStatus.textContent = 'Preparando el acompañamiento…';
  stopDemo();
  try {
    await startAudio();
    if (request !== styleRequest) return;
    const score = style.value === 'imported' ? imported.score : makePattern(patterns[edition.value][Number(style.value)]);
    const buffer = await renderStyle(score);
    if (request !== styleRequest) return;
    styleSource = audio.createBufferSource();
    styleSource.buffer = buffer;
    styleSource.loop = true;
    styleSource.connect(mixer.style);
    styleSource.start();
    styleStatus.textContent = 'Sonando ' + style.selectedOptions[0].textContent + '.';
  } catch {
    if (request !== styleRequest) return;
    stopStyle();
    styleStatus.textContent = 'No se pudo reproducir este estilo.';
  }
});
style.addEventListener('change', stopStyle);

function readStyle(bytes) {
  const view = new DataView(bytes);
  const decoder = new TextDecoder();
  const text = (offset, length) => decoder.decode(new Uint8Array(bytes, offset, length));
  if (bytes.byteLength < 14 || text(0, 4) !== 'MThd') throw new Error('Formato');
  const resolution = view.getUint16(12);
  const trackCount = view.getUint16(10);
  let position = 8 + view.getUint32(4);
  if (!resolution || resolution > 0x7fff || !trackCount || trackCount > 64 || position < 14) throw new Error('Cabecera');
  const notes = [];
  const markers = [];
  const tempos = [];
  let lastTick = 0;
  for (let track = 0; track < trackCount; track++) {
    if (position + 8 > bytes.byteLength || text(position, 4) !== 'MTrk') throw new Error('Pista');
    const end = position + 8 + view.getUint32(position + 4);
    position += 8;
    if (end > bytes.byteLength) throw new Error('Pista incompleta');
    function next() {
      if (position >= end) throw new Error('Evento incompleto');
      return view.getUint8(position++);
    }
    function variable() {
      let value = 0;
      for (let n = 0; n < 4; n++) {
        const b = next();
        value = (value << 7) | (b & 127);
        if (!(b & 128)) return value;
      }
      throw new Error('Evento');
    }
    let tick = 0;
    let running = 0;
    const ongoing = new Map();
    const programs = new Uint8Array(16);
    while (position < end) {
      tick += variable();
      let cmd = next();
      if (cmd < 128) {
        position--;
        if (!running) throw new Error('Estado MIDI');
        cmd = running;
      }
      if (cmd === 0xff) {
        const kind = next();
        const length = variable();
        if (length > end - position) throw new Error('Metadatos incompletos');
        if (kind === 6) markers.push({tick, label:text(position,length).trim()});
        if (kind === 0x51 && length === 3) tempos.push({tick, micros:view.getUint8(position)*65536 + view.getUint16(position+1)});
        position += length;
        if (kind === 0x2f) break;
      } else if (cmd === 0xf0 || cmd === 0xf7) {
        const length = variable();
        position += length;
        if (position > end) throw new Error('Evento largo');
        running = 0;
      } else {
        const kind = cmd & 0xf0;
        if (kind > 0xe0 || kind < 0x80) throw new Error('Mensaje MIDI');
        const chan = cmd & 15;
        running = cmd;
        const key = next();
        const value = kind === 0xc0 || kind === 0xd0 ? 0 : next();
        if (key > 127 || value > 127) throw new Error('Dato MIDI');
        const id = chan * 128 + key;
        if (kind === 0xc0) programs[chan] = key;
        if (kind === 0x80 || kind === 0x90) {
          const previous = ongoing.get(id);
          if (previous) {
            notes.push({...previous,end:tick});
            ongoing.delete(id);
          }
          if (kind === 0x90 && value) ongoing.set(id,{tick, key, velocity:value, program:programs[chan], chan});
        }
      }
    }
    lastTick = Math.max(lastTick,tick);
    position = end;
  }
  markers.sort((a,b) => a.tick - b.tick);
  tempos.sort((a,b) => a.tick - b.tick);
  const main = markers.find(marker => /^Main A$/i.test(marker.label));
  const start = main?.tick || 0;
  const nextSection = main && markers.find(marker => marker.tick > start && /^(main|intro|fill|ending|break)/i.test(marker.label));
  const end = nextSection?.tick || lastTick;
  const microseconds = tempos.filter(tempo => tempo.tick <= start).at(-1)?.micros || 500000;
  const unit = Math.max(150000, Math.min(3000000,microseconds)) / (resolution * 1e6);
  const duration = Math.min(30, (end - start) * unit);
  const part = notes.filter(n => n.tick >= start && n.tick < end && (n.tick - start) * unit < duration);
  if (duration < .25 || !part.length || part.length > 2000) throw new Error('Sección incompatible');
  return {duration,notes:part.map(n => ({
    time:(n.tick - start)*unit, length:Math.max(.035,(n.end - n.tick)*unit),
    key:n.key, velocity:n.velocity, drum:n.chan === 9 || n.chan === 8,
    program:n.program < 8 ? 4 : n.program < 32 ? 26 : n.program < 40 ? 33 : n.program < 56 ? 24 : n.program < 72 ? 73 : 33
  }))};
}

$('style-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  stopStyle();
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('Archivo grande');
    const score = readStyle(await file.arrayBuffer());
    imported = {name:file.name.replace(/\.[^.]+$/, ''), score};
    if (bank) {
      populateStyles();
      style.value = 'imported';
    }
    styleStatus.textContent = 'Estilo cargado. Pulsa Iniciar estilo.';
  } catch {
    styleStatus.textContent = 'No se pudo leer este archivo de estilo. Prueba con un .sty compatible.';
  } finally {
    event.target.value = '';
  }
});

function installRecording(startMixer, title) {
  const button = $('record');
  const player = $('take');
  const save = $('save-take');
  const message = $('record-status');
  let recorder, destination, objectUrl;

  button.addEventListener('click', async () => {
    if (recorder?.state === 'recording') {
      recorder.stop();
      button.disabled = true;
      button.setAttribute('aria-pressed', 'false');
      message.textContent = 'Preparando la grabación…';
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      message.textContent = 'La grabación no está disponible en este navegador.';
      return;
    }
    button.disabled = true;
    try {
      player.pause();
      const {context, output} = await startMixer();
      if (!destination) {
        destination = context.createMediaStreamDestination();
        output.connect(destination);
      }
      const chunks = [];
      const next = new MediaRecorder(destination.stream);
      recorder = next;
      next.addEventListener('dataavailable', event => {
        if (event.data.size) chunks.push(event.data);
      });
      next.addEventListener('stop', () => {
        if (recorder !== next) return;
        recorder = undefined;
        button.textContent = '● Grabar';
        button.disabled = false;
        button.setAttribute('aria-pressed', 'false');
        if (!chunks.length) {
          message.textContent = 'No se guardó audio. Toca unas notas y vuelve a intentarlo.';
          return;
        }
        const type = next.mimeType || chunks[0].type || 'audio/webm';
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = URL.createObjectURL(new Blob(chunks, {type}));
        player.src = save.href = objectUrl;
        const extension = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        const date = new Date().toISOString().slice(0, 19).replaceAll(':','-');
        save.download = title() + '-' + date + '.' + extension;
        player.hidden = save.hidden = false;
        message.textContent = 'Grabación lista. Puedes escucharla o guardarla.';
      });
      next.addEventListener('error', () => {
        if (recorder !== next) return;
        recorder = undefined;
        button.disabled = false;
        button.textContent = '● Grabar';
        button.setAttribute('aria-pressed', 'false');
        message.textContent = 'La grabación se interrumpió. Pulsa Grabar para volver a intentarlo.';
      });
      next.start(1000);
      button.textContent = '■ Parar grabación';
      button.setAttribute('aria-pressed', 'true');
      message.textContent = 'Grabando… Toca las teclas.';
    } catch {
      recorder = undefined;
      message.textContent = 'No se pudo iniciar la grabación.';
    } finally {
      button.disabled = false;
    }
  });
}

installRecording(async () => {
  await startAudio();
  return {context:audio, output:master};
}, () => edition.value);
changeEdition();
