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
let bank, audio, master, midi, input, preferredInput;
let octave = 4;
let selection = 0;

async function startAudio() {
  if (!audio) {
    audio = new AudioContext();
    master = audio.createGain();
    master.gain.value = .62;
    master.connect(audio.destination);
  }
  if (audio.state !== 'running') await audio.resume();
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

function noteOn(id, note, velocity, key) {
  if (!bank || !audio) return;
  release(id);
  const program = Number(sound.value);
  const anchor = bank.anchors.reduce((best, candidate) =>
    Math.abs(note - candidate) < Math.abs(note - best) ? candidate : best);
  const drum = program === 0;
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
  const node = audio.createBufferSource();
  const gain = audio.createGain();
  node.buffer = buffers.get(sample);
  gain.gain.value = velocity / 127;
  if (!drum) {
    node.playbackRate.value = 2 ** ((note - anchor) / 12);
    node.loop = true;
    node.loopStart = .20;
    node.loopEnd = .55;
  }
  node.connect(gain).connect(master);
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
  bank = undefined;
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
    demo.src = edition.value + '-' + part + '.wav';
    try {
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
  releaseAll();
  if (bank) status.textContent = 'Reproducción detenida.';
});
edition.addEventListener('change', changeEdition);
sound.addEventListener('change', releaseAll);
window.addEventListener('blur', releaseAll);
changeEdition();
