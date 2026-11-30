// Phone notifications: the card on the home screen and the row in the menu.
import { usePush, enablePush, disablePush } from '../utils/push';
import { Button, Card } from './ui';

const ERROR_TEXT = 'לא הצלחנו להפעיל. בדוק את החיבור ונסה שוב.';

function Info({ title, text, children }) {
  return (
    <Card className="space-y-2">
      <div className="text-lg font-medium text-text-primary">{title}</div>
      <div className="text-base text-text-secondary leading-relaxed">{text}</div>
      {children}
    </Card>
  );
}

// Shown until notifications are on, or until the cook turned them off in the menu
export function PushCard() {
  const { status, busy, error, optedOut } = usePush();
  if (status === 'hidden' || status === 'on' || optedOut) return null;
  if (status === 'ios-browser') {
    return <Info title="כדי לקבל התראות" text="לחץ על שיתוף, אחר כך ״הוסף למסך הבית״, ופתח את האפליקציה מהאייקון." />;
  }
  if (status === 'denied') {
    return <Info title="ההתראות חסומות" text="פתח את הגדרות הטלפון, אחר כך התראות, ואפשר לוילה אכדיה." />;
  }
  return (
    <Info title="התראות על הודעות לצוות" text={error ? ERROR_TEXT : 'כבויות בטלפון הזה'}>
      <Button variant="secondary" fullWidth onClick={enablePush} disabled={busy}>הפעל התראות</Button>
    </Info>
  );
}

export function PushMenuRow({ className = '' }) {
  const { status, busy, error } = usePush();
  if (status !== 'on' && status !== 'off') return null;
  const on = status === 'on';
  return (
    <button
      type="button"
      onClick={on ? disablePush : enablePush}
      disabled={busy}
      className={`w-full flex items-center justify-between gap-3 px-4 min-h-[64px] rounded-xl text-right text-lg font-medium text-text-primary transition-colors duration-150 active:bg-white/10 disabled:opacity-40 ${className}`}
      style={{ border: '1px solid var(--border)' }}
    >
      <span>{on ? 'התראות פעילות' : error ? ERROR_TEXT : 'הפעל התראות'}</span>
      {on && <span className="text-base text-text-secondary">כבה</span>}
    </button>
  );
}
