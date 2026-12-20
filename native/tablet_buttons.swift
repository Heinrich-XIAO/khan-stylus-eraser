// Chrome native messaging host: reports presses of the tablet's four express
// keys. macOS ignores them (they arrive on digitizer page 0x0D, usage 0x00,
// as bits 16-19), so the browser never sees them as input events.
import Foundation
import IOKit.hid

let vendorID = 0x0b57, productID = 0x80b5
let buttonNames: [(bit: Int, name: String)] = [
  (0x80000, "bottom"), (0x40000, "third"), (0x20000, "second"), (0x10000, "top"),
]

func send(_ message: [String: Any]) {
  let body = try! JSONSerialization.data(withJSONObject: message)
  var length = UInt32(body.count).littleEndian
  FileHandle.standardOutput.write(Data(bytes: &length, count: 4) + body)
}

// The browser closes stdin when the extension disconnects.
Thread.detachNewThread {
  while !FileHandle.standardInput.availableData.isEmpty {}
  exit(0)
}

var held = 0
let manager = IOHIDManagerCreate(kCFAllocatorDefault, IOOptionBits(kIOHIDOptionsTypeNone))
IOHIDManagerSetDeviceMatching(manager, [kIOHIDVendorIDKey: vendorID, kIOHIDProductIDKey: productID] as CFDictionary)
IOHIDManagerRegisterInputValueCallback(manager, { _, _, _, value in
  let element = IOHIDValueGetElement(value)
  guard IOHIDElementGetUsagePage(element) == 0x0D, IOHIDElementGetUsage(element) == 0 else { return }
  let bits = IOHIDValueGetIntegerValue(value)
  for (bit, name) in buttonNames where bits & bit != 0 && held & bit == 0 {
    send(["press": name])
  }
  held = bits
}, nil)
IOHIDManagerScheduleWithRunLoop(manager, CFRunLoopGetMain(), CFRunLoopMode.defaultMode.rawValue)
IOHIDManagerOpen(manager, IOOptionBits(kIOHIDOptionsTypeNone))
send(["ready": true])
CFRunLoopRun()
