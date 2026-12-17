// Vue only. Keep widget instances, callbacks, values and serialisation in their native order.
const root = '[data-node-type="ProductionSlateV5Preview001"] [data-testid="node-widgets"]';
const row = name => '[data-widget-name="' + name + '"]';
const grid = root + ['output_root','production_name','Browse','production_code','audio_format']
    .map(name => ':has(> ' + row(name) + ')').join('');
const paired = grid + ['production_code','suffix','scene','shot']
    .map(name => ':has(> ' + row(name) + ':not([data-linked]))').join('');

function heading(name, title) {
    const start = {DESTINATION:108, SHOT:60, FORMATS:86}[title];
    const target = grid + ' > ' + row(name);
    return `
    ${target} { margin-top: 20px; position: relative; }
    ${target}::before {
        content: "${title}"; position: absolute; left: 14px; top: -20px;
        width: calc(100cqw - 28px); height: 20px; display: flex;
        align-items: center; color: #d5b7f0; font: 700 11px/20px system-ui;
        pointer-events: none; white-space: nowrap;
    }
    ${target}::after {
        content: ""; position: absolute; top: -10px;
        left: ${start}px;
        width: calc(100cqw - ${start + 14}px);
        height: 1px; background: #6d547e; pointer-events: none;
    }`;
}

if (!document.getElementById('ps-v5-c3')) {
    const style = document.createElement('style');
    style.id = 'ps-v5-c3';
    style.textContent = `
    ${grid} {
        display: grid; container: slate018 / inline-size; flex: none;
        grid-template-columns: repeat(10, minmax(0, 1fr)); align-content: start;
        row-gap: 4px; width: 100%;
    }
    ${grid} > [data-widget-name] {
        grid-column: 1 / -1; min-width: 0; margin-block: 0;
    }
    ${heading('output_root','DESTINATION')}
    ${heading('production_code','SHOT')}
    ${heading('audio_format','FORMATS')}
    ${grid} > ${row('Browse')} button { background-color: #60427c; color: white; }
    ${grid} > ${row('Browse')} button:hover { background-color: #775698; }
    @container slate018 (min-width: 320px) {
        ${paired} > ${row('output_root')} { order: -5; }
        ${paired} > ${row('production_name')} { order: -4; }
        ${paired} > ${row('Browse')} { order: -3; }
        ${paired} > ${row('production_code')} { order: -2; grid-column: 1 / 5; margin-right: 12px; }
        ${paired} > ${row('suffix')} { order: -1; grid-column: 5 / -1; margin-top: 20px; margin-left: 0; }
        ${paired} > ${row('scene')} { grid-column: 1 / 6; margin-right: 12px; }
        ${paired} > ${row('shot')} { grid-column: 6 / -1; margin-left: 0; }
    }`;
    document.head.appendChild(style);
}
