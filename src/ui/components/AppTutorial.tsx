import React, {useEffect, useRef} from 'react';
import {CalendarDays, CircleHelp, RefreshCw, Users} from 'lucide-react';
import {Button} from './Button.js';

export const TUTORIAL_KEY = 'catalyst-tutorial-seen';

export const tutorialSteps = [
  {
    id:'sync', title:'Sync your university data', icon:RefreshCw,
    description:<>Use <strong>Sync</strong> at the top. Pick VTOP, LMS, VITOL, or all three. You’ll see a confirmation when the sync finishes.</>,
  },
  {
    id:'calendar', title:'Plan your week', icon:CalendarDays,
    description:<>Open <strong>Calendar</strong> to see what’s due. Select a date and click <strong>Add event</strong> for a personal event or class reminder.</>,
  },
  {
    id:'rooms', title:'Share class reminders', icon:Users,
    description:<>Open <strong>Classrooms</strong> to create a group, join an invite, or share a reminder. You’ll find it at the bottom on phones and in the sidebar on laptops.</>,
  },
  {
    id:'help', title:'Find help any time', icon:CircleHelp,
    description:<>Click the <strong>Help</strong> button with the question mark at the top for step-by-step instructions. You can restart this tour there.</>,
  },
] as const;

export function AppTutorial({step, onStep, onClose, onHelp}: {
  step: number; onStep: (step: number) => void; onClose: () => void; onHelp: () => void;
}) {
  const {title, description, icon:Icon} = tutorialSteps[step]!;
  const heading = useRef<HTMLHeadingElement>(null);
  const last = step === tutorialSteps.length - 1;
  useEffect(() => {
    const previous = document.activeElement;
    heading.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[aria-modal="true"],dialog[open]')) onClose();
    };
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', escape);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true});
    };
  }, [onClose]);

  return <section className="app-tutorial" aria-labelledby="app-tutorial-title">
    <div className="app-tutorial-header">
      <p>Quick tour <span>{step + 1} of {tutorialSteps.length}</span></p>
      <button type="button" className="workspace-text-link" onClick={onClose}>Skip tutorial</button>
    </div>
    <div className="app-tutorial-step">
      <div className="app-tutorial-icon"><Icon size={22} aria-hidden="true"/></div>
      <div aria-live="polite">
        <h2 id="app-tutorial-title" ref={heading} tabIndex={-1}>{title}</h2>
        <p>{description}</p>
      </div>
    </div>
    <div className="app-tutorial-actions">
      {step > 0 && <Button size="sm" variant="outline" onClick={() => onStep(step - 1)}>Back</Button>}
      <Button size="sm" className="classroom-primary" onClick={last ? onHelp : () => onStep(step + 1)}>
        {last ? 'Open Help' : 'Next'}
      </Button>
    </div>
  </section>;
}
