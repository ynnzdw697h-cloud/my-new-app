import { useEffect, useState } from 'react';

function currentTime() {
  return new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
}

// Current time for the top header. Checked every second so it flips with the minute;
// React skips the re-render while the text is unchanged.
export default function Clock() {
  const [time, setTime] = useState(currentTime);

  useEffect(() => {
    const update = () => setTime(currentTime());
    const id = setInterval(update, 1000);
    // A locked phone pauses timers: refresh as soon as the screen is back
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  return (
    <time aria-label={`השעה ${time}`} className="text-lg font-semibold tabular-nums text-text-primary flex-shrink-0" dir="ltr" style={{ fontFamily: 'Inter, sans-serif' }}>
      {time}
    </time>
  );
}
