# soum-code.github.io

[![The portfolio's first screen: a glowing stone wheel with one broken red spoke, in a courtyard at night](preview.jpg)](https://soum-code.github.io/)

**[Open the site](https://soum-code.github.io/)**

I build LLM agent systems, then check where they fail. In every shape on this site, only the part that failed is red.

| Shape | What it shows |
|---|---|
| Wheel, after the ones at Konark | One spoke is broken on the first screen. On the last one it is whole. |
| Chain of steps | [AgentTrace](https://github.com/Soum-Code/agenttrace): one bad step, with three rings of checks around it |
| Signals | [AgentPulse](https://github.com/Soum-Code/agentpulse): many agents, one drifting off |
| Leaning tower | [CAR](https://github.com/Soum-Code/CAR): sound blocks stacked on a false one |

## How it is made

Plain HTML, CSS and WebGL2 with no libraries and no build step. Up to 42,000 particles, lighting, wet-floor reflections and bloom are all in [`script.js`](script.js).

The page is normal HTML first, so all the text still shows without WebGL or JavaScript. It respects the reduced-motion setting, and it times the GPU and lowers its resolution on slow machines.

## Run it

```
python -m http.server 5180
```

Then open http://127.0.0.1:5180/.

Built with [Claude Code](https://claude.com/claude-code).
