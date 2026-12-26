// Sensors are only wired to parts that compute, so that no other part acts on
// a reading that nothing has checked.

for (const connection of project.connections) {
  if (connection.protocol?.label === "power-dc") continue;
  const { from, to } = connection;
  for (const [part, other] of [
    [from.instance, to.instance],
    [to.instance, from.instance],
  ]) {
    if (part.tags.includes("sensor") && !other.tags.includes("compute")) {
      report.error(
        `${part} is wired to ${other}, which does not compute`,
        connection,
      );
    }
  }
}
