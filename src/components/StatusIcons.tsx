import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

/**
 * Car wash icon: compact car front silhouette with overhead water droplets.
 */
export function CarWashIcon({ className = 'w-4 h-4', ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Overhead water droplets */}
      <path d="M7 2.8l-1 2.2" />
      <path d="M12 2.2v2.4" />
      <path d="M17 2.8l1 2.2" />
      <circle cx="9.5" cy="5.8" r="0.6" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="5.8" r="0.6" fill="currentColor" stroke="none" />
      {/* Car body */}
      <path d="M5.5 13.5l1.4-4.1A2 2 0 0 1 8.8 8h6.4a2 2 0 0 1 1.9 1.4l1.4 4.1" />
      <path d="M3.5 14.5A1.5 1.5 0 0 1 5 13h14a1.5 1.5 0 0 1 1.5 1.5V18a1 1 0 0 1-1 1H18v1.2a.8.8 0 0 1-.8.8h-.9a.8.8 0 0 1-.8-.8V19h-7v1.2a.8.8 0 0 1-.8.8h-.9a.8.8 0 0 1-.8-.8V19H4.5a1 1 0 0 1-1-1v-3.5z" />
      {/* Headlights */}
      <circle cx="7.2" cy="16" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="16.8" cy="16" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * Workshop icon: wrench crossed neatly over a subtle mechanical gear.
 */
export function WorkshopIcon({ className = 'w-4 h-4', ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Subtle car-lift / gear arc top-left */}
      <path d="M4.5 9.5a5 5 0 0 1 7.2-4.5" />
      <path d="M4 12.5l2.2-1" />
      {/* Bold wrench */}
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </svg>
  );
}

/**
 * No-wash icon: car wash silhouette with a crisp diagonal slash.
 */
export function NoWashIcon({ className = 'w-4 h-4', ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Water droplet */}
      <path d="M12 3.2C9.5 6.8 6.8 9.8 6.8 13.2a5.2 5.2 0 0 0 8.9 3.6" />
      <path d="M17.1 13.7A5.2 5.2 0 0 0 12 3.2" />
      {/* Diagonal slash */}
      <path d="M4 4l16 16" strokeWidth={2.2} />
    </svg>
  );
}

/**
 * Mechanic + checkmark icon: recognizable technician bust (cap, head, shoulders)
 * paired with a bold checkmark indicating the vehicle has been worked/released by taller.
 */
export function MechanicCheckIcon({ className = 'w-5 h-4', ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 28 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Mechanic cap / hard hat with visor */}
      <path d="M4.2 6.8a4.2 4.2 0 0 1 8.4 0" fill="currentColor" stroke="none" />
      <path d="M3.2 7h10.8" strokeWidth={1.9} />
      {/* Mechanic head */}
      <circle cx="8.4" cy="9.7" r="2.7" strokeWidth={1.8} />
      {/* Mechanic shoulders / overalls */}
      <path d="M2.6 18.2a5.8 5.8 0 0 1 11.6 0" strokeWidth={1.9} />
      {/* Bold checkmark ("palomita") */}
      <path d="M16.2 10.6l3 3.1 6-6.6" strokeWidth={2.8} />
    </svg>
  );
}

/**
 * Takumi icon: horizontal tablet held by the left hand while the right index finger taps the screen.
 */
export function TakumiIcon({ className = 'w-4 h-4', ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 28 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Tablet outer frame */}
      <path d="M17.2 17H7.4a2.2 2.2 0 0 1-2.2-2.2V5.4a2.2 2.2 0 0 1 2.2-2.2h14.8a2.2 2.2 0 0 1 2.2 2.2v9.1" />
      {/* Left bezel & home/sensor slit */}
      <path d="M7.8 3.2v13.8" strokeWidth={1.2} />
      <path d="M6.5 9.2v2.4" strokeWidth={1.3} />
      {/* Right bezel */}
      <path d="M22.2 3.2v8.2" strokeWidth={1.2} />
      {/* Left hand holding lower-left corner */}
      <path d="M2.6 19.2c.3-2.5 1-4.8 2.4-6.1l2.4-2.1c.6-.5 1.3.2.9.9l-1.9 2.3" />
      <path d="M6.6 19.8c1-1.6 2.1-2.4 3.5-2.8" />
      <path d="M4.8 14.5l1.2-.8" strokeWidth={1.3} />
      {/* Right hand tapping screen with index finger */}
      <path d="M18.7 13.8v-4a1.1 1.1 0 0 1 2.2 0v4" />
      <path d="M20.9 13v-1.2a1 1 0 0 1 2 0V13" />
      <path d="M22.9 13.4v-.8a1 1 0 0 1 2 0v2.6c0 2.6-.7 4.4-1.5 5.4h-4.6c-.9-1.2-1.7-2.6-1.7-4.5v-1.5c0-.6.5-1.1 1.1-1.1h.5" />
    </svg>
  );
}


