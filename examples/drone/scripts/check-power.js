// Every electronic part needs a power input that is connected to something.
// A part without one is only a warning: the model may not say so yet.

/** The ports `instance` takes power in through. */
const powerInputs = (instance) =>
  instance.ports.filter(
    (port) => port.protocolName === "power-dc" && port.role === "consumer",
  );

const connected = new Set(
  project.connections.flatMap(({ from, to }) => [from.port, to.port]),
);

// The same definition can be placed many times: say so once.
const missing = new Set();

for (const instance of project.instances) {
  if (!instance.tags.includes("electronics")) continue;
  const inputs = powerInputs(instance);
  if (inputs.length === 0) missing.add(instance.definition);
  for (const port of inputs) {
    if (!connected.has(port)) {
      report.error(`${port} is not connected to a power source`, port);
    }
  }
}

for (const component of missing) {
  report.warning(`${component} has no power input`, component);
}

console.log(`Checked ${project.instances.length} parts`);
