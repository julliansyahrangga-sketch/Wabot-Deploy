'use strict';

let currentLine = '';

function colorFor(percent) {
    if (percent <= 20) return '\x1b[31m'; // merah
    if (percent <= 30) return '\x1b[95m'; // pink
    if (percent <= 60) return '\x1b[32m'; // hijau
    if (percent <= 80) return '\x1b[36m'; // cyan
    if (percent < 100) return '\x1b[33m'; // kuning
    return '\x1b[92m';                    // hijau terang
}

function draw(line) {
    currentLine = line;
    process.stdout.write('\r\x1b[2K' + line);
}

function suspend() {
    if (!currentLine) return false;
    process.stdout.write('\r\x1b[2K');
    return true;
}

function resume(wasActive) {
    if (wasActive && currentLine) {
        process.stdout.write('\r\x1b[2K' + currentLine);
    }
}

function createProgress(label = 'PROCESS') {
    let finished = false;

    function update(percent, stage) {
        if (finished) return;

        const value = Math.max(1, Math.min(100, Math.round(percent)));
        const width = 20;
        const filled = Math.round((value / 100) * width);
        const color = colorFor(value);
        const reset = '\x1b[0m';
        const bar = '█'.repeat(filled) + '░'.repeat(width - filled);

        draw(`[${label}] ${color}${bar}${reset} ${color}${String(value).padStart(3)}%${reset}  ${stage}`);
    }

    function done() {
        if (finished) return;
        update(100, 'COMPLETE');
        process.stdout.write('\n');
        currentLine = '';
        finished = true;
    }

    function fail() {
        if (finished) return;
        const reset = '\x1b[0m';
        draw(`[${label}] \x1b[31m${'█'.repeat(20)} FAILED${reset}`);
        process.stdout.write('\n');
        currentLine = '';
        finished = true;
    }

    return { update, done, fail };
}

module.exports = { createProgress, suspend, resume };
