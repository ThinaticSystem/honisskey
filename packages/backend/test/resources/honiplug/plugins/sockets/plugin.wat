(component
  (import "wasi:sockets/instance-network@0.2.10" (instance $network
    (export "network" (type (sub resource)))
    (export "instance-network" (func (result u32)))))
  (alias export $network "instance-network" (func $open))
  (core func $lowered (canon lower (func $open)))
  (core module $main (import "host" "open" (func (result i32))))
  (core instance (instantiate $main (with "host" (instance (export "open" (func $lowered)))))))
