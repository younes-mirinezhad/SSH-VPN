export function clampRestartMinutes(value) {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n) || n < 1)
        return 1;
    return n;
}

export function restartIntervalSeconds(minutes) {
    return clampRestartMinutes(minutes) * 60;
}
