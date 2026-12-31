package main

import "net"

func listen(a string) (net.Listener, error) { return net.Listen("tcp", a) }
