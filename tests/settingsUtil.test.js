imports.system.exit = imports.system.exit || (c => { throw new Error(`exit ${c}`); });

const { clampRestartMinutes, restartIntervalSeconds } = await import('../extension/settingsUtil.js');

function assertEq(a, b, msg) {
    if (a !== b)
        throw new Error(`${msg}: expected ${b}, got ${a}`);
}

assertEq(clampRestartMinutes(15), 15, 'default-ish');
assertEq(clampRestartMinutes(1), 1, 'min');
assertEq(clampRestartMinutes(0), 1, 'zero');
assertEq(clampRestartMinutes(-3), 1, 'neg');
assertEq(clampRestartMinutes(2.9), 2, 'floor');
assertEq(clampRestartMinutes('8'), 8, 'string');
assertEq(clampRestartMinutes('x'), 1, 'nan');
assertEq(restartIntervalSeconds(1), 60, '1min');
assertEq(restartIntervalSeconds(15), 900, '15min');
assertEq(restartIntervalSeconds(0), 60, 'clamp0');

print('OK settingsUtil');
