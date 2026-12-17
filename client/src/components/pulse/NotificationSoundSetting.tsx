import { useEffect, useId, useState } from 'react';
import { AlarmClock, AudioLines, ChevronDown, Download, Music2, Pause, PhoneCall, Play, Square } from 'lucide-react';
import {
  getCrewCheckNotificationSound, NOTIFICATION_SOUND_KEY, previewCrewCheckNotificationSound,
  seekSoundPreview, setCrewCheckNotificationSound, stopCrewCheckNotificationSound, subscribeSoundPreview,
  toggleSoundPreview, type NotificationSound, type SoundPreviewState,
} from './pulseSound';
import { alertSounds, listeningTracks, type AlertSound, type ListeningTrack } from './soundCatalog';
import './notification-sound.css';

const alerts = Object.keys(alertSounds) as AlertSound[];
const tracks = Object.keys(listeningTracks) as ListeningTrack[];

function clock(value: number) {
  return Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0');
}

export default function NotificationSoundSetting() {
  const id = useId();
  const [sound, setSound] = useState(getCrewCheckNotificationSound);
  const [preview, setPreview] = useState({ state: 'idle' as SoundPreviewState, source: '', position: 0, duration: 0 });
  const [saveError, setSaveError] = useState(false);
  const selectedPlaying = preview.source === 'selected';
  useEffect(() => {
    const unsubscribe = subscribeSoundPreview((state, source, audio) => {
      setPreview({
        state, source: source ?? '', position: audio?.currentTime || 0,
        duration: audio && Number.isFinite(audio.duration) ? audio.duration : 0,
      });
    });
    const sync = (event: StorageEvent) => {
      if (event.key === NOTIFICATION_SOUND_KEY || event.key === null) setSound(getCrewCheckNotificationSound());
    };
    window.addEventListener('storage', sync);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', sync);
      stopCrewCheckNotificationSound(true);
    };
  }, []);
  function change(value: NotificationSound) {
    setSaveError(!setCrewCheckNotificationSound(value));
    setSound(getCrewCheckNotificationSound());
  }
  function status() {
    if (saveError) return 'Não foi possível salvar a preferência neste navegador.';
    if (preview.state === 'error') return 'Não foi possível tocar o som. Tente novamente e confira o áudio do navegador.';
    if (selectedPlaying) return sound === 'crewcheck' ? 'Ouvindo um exemplo de atualização de escala.' : 'Reproduzindo a prévia.';
    if (sound === 'off') return 'Som adicional desativado.';
    if (sound === 'crewcheck') return 'Cada aviso tem um toque. A prévia usa o som de atualização de escala.';
    return 'Seleção salva. O navegador pode limitar a reprodução.';
  }
  return <section className="cz-toolbox cc-notification-sound" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>Som dos avisos no app</h3>
    <p id={`${id}-detail`}>Com o Pulse ativo e o app em foco, os avisos podem tocar neste navegador. Os sons do aparelho continuam nas configurações do sistema.</p>
    <div className="cz-tool-actions cc-notification-sound-controls">
      <label htmlFor={`${id}-select`}>Som de notificação
        <select id={`${id}-select`} value={sound} aria-describedby={`${id}-detail`} onChange={(event) => change(event.target.value as NotificationSound)}>
          <option value="off">Sem som adicional (padrão)</option>
          <option value="crewcheck">CrewCheck por tipo de aviso</option>
          <optgroup label="Um toque para todos os avisos">
            {alerts.map(key => <option key={key} value={key}>{alertSounds[key]}</option>)}
            <option value="a320-interphone">Interfone A320 · gravação CC0</option>
          </optgroup>
        </select>
      </label>
      <button type="button" disabled={sound === 'off'} onClick={() => selectedPlaying ? stopCrewCheckNotificationSound(true) : void previewCrewCheckNotificationSound()}>
        {selectedPlaying ? 'Parar prévia' : 'Ouvir prévia'}
      </button>
    </div>
    <p className="cc-notification-sound-status" role="status" aria-live="polite">{status()}</p>
    {sound === 'crewcheck' && <small>Portão avisa sobre o embarque. Saída indica trânsito ou deslocamento. Atenção sinaliza meteorologia, regulamentação, lembretes e erros. Os demais avisos usam Atualização ou Confirmação.</small>}
    {sound === 'a320-interphone' && <small>Gravação de interfone descrita pelo autor, Shamrock132. Inclui o clique final do telefone. <a href="https://freesound.org/people/Shamrock132/sounds/245851/" target="_blank" rel="noopener noreferrer">Fonte</a> · <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener noreferrer">CC0 1.0</a>. Sem vínculo com o fabricante. Evite usar durante operações.</small>}
    <details className="cc-sound-library" onToggle={event => {
      if (!event.currentTarget.open && !selectedPlaying) stopCrewCheckNotificationSound(true);
    }}>
      <summary><AudioLines aria-hidden size={20}/>Sons do CrewCheck<ChevronDown aria-hidden size={16}/></summary>
      <p>Ouça os instrumentos sem alterar sua seleção.</p>
      <h4>Toques e assinatura</h4>
      <div className="cc-sound-clips">
        {alerts.map(key => {
          const active = preview.source === key;
          const Icon = active ? Square : Play;
          return <button type="button" key={key} aria-label={(active ? 'Parar ' : 'Ouvir ') + alertSounds[key]}
            data-active={active} onClick={() => toggleSoundPreview(key)}>
            <Icon aria-hidden size={14} fill="currentColor"/>{alertSounds[key]}
          </button>;
        })}
      </div>
      <h4>Temas, despertador e chamada</h4>
      {tracks.map(key => {
        const { title, description } = listeningTracks[key];
        const active = preview.source === key;
        const playing = active && preview.state === 'playing';
        const Icon = playing ? Pause : Play;
        const TrackIcon = key === 'despertar' ? AlarmClock : key === 'chamada' ? PhoneCall : Music2;
        return <div key={key} className="cc-sound-track" data-active={active}>
          <div className="cc-sound-row">
            <TrackIcon aria-hidden size={18}/>
            <div><strong>{title}</strong><small>{description}</small></div>
            <button type="button" aria-label={(playing ? 'Pausar ' : active ? 'Continuar ' : 'Ouvir ') + title} onClick={() => toggleSoundPreview(key)}>
              <Icon aria-hidden fill="currentColor" size={16}/>
            </button>
            {active && <button type="button" aria-label={'Parar ' + title} onClick={() => stopCrewCheckNotificationSound(true)}>
              <Square aria-hidden fill="currentColor" size={14}/>
            </button>}
          </div>
          {key === 'chamada' && <a className="cc-sound-download" href="/assets/sounds/crewcheck/chamada.mp3" download="CrewCheck-Chamada.mp3">
            <Download aria-hidden size={16}/>Baixar toque de chamada
          </a>}
          {active && <div className="cc-sound-progress">
            <span>{clock(preview.position)}</span>
            <input type="range" min={0} max={preview.duration} step="0.1" disabled={!preview.duration}
              value={preview.position} aria-label={'Posição de ' + title} aria-valuetext={clock(preview.position)}
              onChange={event => seekSoundPreview(key, Number(event.target.value))}/>
            <span>{clock(preview.duration)}</span>
          </div>}
        </div>;
      })}
    </details>
  </section>;
}
