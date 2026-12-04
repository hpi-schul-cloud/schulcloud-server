import { type Socket as IoSocket } from 'socket.io';
import { type ICurrentUser } from '../auth-guard';

// ticketJwt is set server-side after a board collaboration ticket was redeemed. It is not client-controlled.
export type Socket = IoSocket & { handshake: { user?: ICurrentUser; ticketJwt?: string } };
