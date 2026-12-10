import { useState } from 'react';
import type { Technology } from '../types';
import { Modal } from './Modal';
import { TechnologyPicker } from './TechnologyPicker';

interface OnboardingProps {
  technologies: Technology[];
  selected: string[];
  versions: Record<string, string>;
  onToggle: (id: string) => void;
  onVersion: (id: string, value: string) => void;
  onAddCustom: (name: string) => void;
  onFinish: () => void;
}

export function Onboarding(props: OnboardingProps) {
  const [name, setName] = useState('');

  const addCustom = () => {
    const value = name.trim();
    if (!value) return;
    props.onAddCustom(value);
    setName('');
  };

  return (
    <Modal
      title="What do you use?"
      subtitle="Pick the technologies you run. SecWeather uses them to turn the security feed into your personal weather."
      onClose={props.onFinish}
      wide
      footer={
        <>
          <button type="button" className="btn ghost" onClick={props.onFinish}>
            Explore without selecting
          </button>
          <button type="button" className="btn primary" onClick={props.onFinish}>
            {props.selected.length === 0
              ? 'Continue'
              : `Start watching ${props.selected.length} ${props.selected.length === 1 ? 'technology' : 'technologies'}`}
          </button>
        </>
      }
    >
      {props.selected.length > 0 && (
        <div className="selected-strip">
          {props.selected.map((id) => {
            const tech = props.technologies.find((entry) => entry.id === id);
            return tech ? (
              <button type="button" className="chip chip-active" key={id} onClick={() => props.onToggle(id)}>
                {tech.name} ×
              </button>
            ) : null;
          })}
        </div>
      )}

      <div className="custom-add">
        <input
          type="text"
          value={name}
          maxLength={60}
          placeholder="Can't find it? Add any technology by name…"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              addCustom();
            }
          }}
          aria-label="Add a custom technology"
        />
        <button type="button" className="btn" onClick={addCustom} disabled={!name.trim()}>
          Add
        </button>
      </div>

      <TechnologyPicker
        technologies={props.technologies}
        selected={props.selected}
        onToggle={props.onToggle}
        versions={props.versions}
        onVersion={props.onVersion}
      />

      <p className="hint">
        You can add anything to <code>data/technologies.json</code> as a contributor, or add a custom entry here.
        No account is needed and nothing leaves your machine.
      </p>
    </Modal>
  );
}
