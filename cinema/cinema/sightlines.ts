import type { CinemaSeat } from './types';

export interface SightlineReport {
  seatCount: number;
  sampledTargetsPerSeat: number;
  blockedSeats: number;
  minimumClearance: number;
  maximumEyeAdjustment: number;
  adjustedSeats: number;
}

/**
 * Conservative lower-screen sightline audit for every designated viewpoint.
 *
 * Each eye is tested against five points along the physical lower screen mask.
 * Every seat in a closer row is treated as an upper-back/headrest obstruction.
 * If required, only the camera eye is raised; chair and room geometry is untouched.
 * The calculation runs once at auditorium construction, never in the render loop.
 */
export function calibrateSeatSightlines(seats: CinemaSeat[]): SightlineReport {
  const targetXs = [-14, -7, 0, 7, 14];
  const targetY = 0.58; // lower physical mask; active 16:9 picture begins higher
  const targetZ = -20.7;
  const headTopLocal = 1.81;
  const headHalfWidth = 0.5;
  const safetyClearance = 0.045;
  let maximumEyeAdjustment = 0;
  let adjustedSeats = 0;
  let minimumClearance = Number.POSITIVE_INFINITY;

  for (const seat of seats) {
    const eye = seat.eye;
    const originalEyeY = eye[1];
    let requiredEyeY = originalEyeY;

    for (const targetX of targetXs) {
      const targetZForCurve = targetZ + (targetX * targetX) / 620;
      const eyeToTargetZ = eye[2] - targetZForCurve;
      for (const obstruction of seats) {
        if (obstruction.row >= seat.row) continue;
        const sin = Math.sin(obstruction.yaw);
        const cos = Math.cos(obstruction.yaw);
        // Center of the existing rounded headrest after the seat's yaw transform.
        const headX = obstruction.position[0] + sin * 0.43;
        const headZ = obstruction.position[2] + cos * 0.43;
        const t = (eye[2] - headZ) / eyeToTargetZ;
        if (t <= 0.025 || t >= 0.985) continue;
        const lineX = eye[0] + (targetX - eye[0]) * t;
        const localX = cos * (lineX - headX);
        if (Math.abs(localX) > headHalfWidth) continue;

        const headTop = obstruction.position[1] + headTopLocal;
        // lineY = eyeY * (1-t) + targetY*t. Solve for an eye
        // elevation that passes safely above this specific headrest.
        const required = (headTop + safetyClearance - targetY * t) / (1 - t);
        requiredEyeY = Math.max(requiredEyeY, required);
      }
    }

    eye[1] = requiredEyeY;
    const adjustment = requiredEyeY - originalEyeY;
    if (adjustment > 0.001) adjustedSeats += 1;
    maximumEyeAdjustment = Math.max(maximumEyeAdjustment, adjustment);
  }

  // Independent verification pass using the final eye positions.
  let blockedSeats = 0;
  for (const seat of seats) {
    const eye = seat.eye;
    let seatMinimum = Number.POSITIVE_INFINITY;
    for (const targetX of targetXs) {
      const targetZForCurve = targetZ + (targetX * targetX) / 620;
      const eyeToTargetZ = eye[2] - targetZForCurve;
      for (const obstruction of seats) {
        if (obstruction.row >= seat.row) continue;
        const sin = Math.sin(obstruction.yaw);
        const cos = Math.cos(obstruction.yaw);
        const headX = obstruction.position[0] + sin * 0.43;
        const headZ = obstruction.position[2] + cos * 0.43;
        const t = (eye[2] - headZ) / eyeToTargetZ;
        if (t <= 0.025 || t >= 0.985) continue;
        const lineX = eye[0] + (targetX - eye[0]) * t;
        if (Math.abs(cos * (lineX - headX)) > headHalfWidth) continue;
        const lineY = eye[1] * (1 - t) + targetY * t;
        const clearance = lineY - (obstruction.position[1] + headTopLocal);
        seatMinimum = Math.min(seatMinimum, clearance);
      }
    }
    if (seatMinimum < safetyClearance - 0.0001) blockedSeats += 1;
    if (Number.isFinite(seatMinimum)) minimumClearance = Math.min(minimumClearance, seatMinimum);
  }

  return {
    seatCount: seats.length,
    sampledTargetsPerSeat: targetXs.length,
    blockedSeats,
    minimumClearance: Number.isFinite(minimumClearance) ? minimumClearance : targetY,
    maximumEyeAdjustment,
    adjustedSeats,
  };
}
