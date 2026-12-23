# Makes run-codex.ts of run.ts: the worker's parts stay the stand-in's (through Claude Code's adapter), and the project's
# executor is changed to Codex while the stand-in works, so that the judgment is Codex's.
import sys
s=open(sys.argv[1]).read()
def sub(a,b):
    global s
    assert s.count(a)==1,(s.count(a),a); s=s.replace(a,b)
sub("  VIGIVELA_CODEX: join(base, 'no-codex'),","  VIGIVELA_CODEX: process.env.VIGIVELA_CODEX ?? '',\n  VIGIVELA_CODEX_LOGIN_DIR: process.env.VIGIVELA_CODEX_LOGIN_DIR ?? '',")
sub("  let state = '';\n","  let state = '';\n  let changed = false;\n")
sub("    state = `${s.state}/${s.pendingDecision?.kind ?? ''}`;\n","""    state = `${s.state}/${s.pendingDecision?.kind ?? ''}`;
    if (!changed && s.state === 'running') {
      const now = await cli(project, ['config']);
      const payer = String(now.connections?.find((c: Json) => c.executor === 'codex-cli')?.billingSource ?? '');
      if (!payer) throw new Error(`no Codex: ${JSON.stringify(now).slice(0, 1500)}`);
      await cli(project, ['config', 'executor', 'codex-cli', '--billing', payer, '--max-attempts', '2', '--max-tokens', '2000000', '--call-timeout', '900', ...(process.env.CODEX_MODEL ? ['--model', process.env.CODEX_MODEL] : [])]);
      changed = true;
    }
""")
sub("SELECT outcome, response, model FROM role_calls","SELECT outcome, response, model, executor FROM role_calls")
sub("model: call.model, verdicts","model: call.model, executor: call.executor, verdicts")
open(sys.argv[2],'w').write(s)
