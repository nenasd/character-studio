// An IPC channel gives an exact owner lifetime, without polling/reusing PIDs.
// Losing the desktop controller terminates the JS worker; native guard jobs
// observe that exit and terminate their own Python/converter descendants.
export function bindControllerLifetime(owner=process) {
  if(!owner.connected)return ()=>{};
  const disconnected=()=>owner.exit(1);
  owner.once('disconnect',disconnected);
  return ()=>{owner.removeListener('disconnect',disconnected);if(owner.connected)owner.disconnect();};
}
