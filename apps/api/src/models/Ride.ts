import { Schema, model, type InferSchemaType } from 'mongoose';
import { RIDE_STATUSES } from '@radiotaxi/shared';
import { cleanJSON } from '../lib/toJSON.js';
import { PointSchema } from './geo.js';

const LandmarkSchema = new Schema({ name: String, distanceM: Number }, { _id: false });

const PlaceSchema = new Schema(
  {
    text: String,
    references: String,
    location: { type: PointSchema, default: undefined },
    /** Lugar conocido cerca ("Cerca de Basílica de Guadalupe"), para que el conductor ubique. */
    landmark: { type: LandmarkSchema, default: undefined },
  },
  { _id: false },
);

const OfferSchema = new Schema(
  {
    driver: { type: Schema.Types.ObjectId, ref: 'Driver', required: true },
    sentAt: { type: Date, default: () => new Date() },
    /** Hasta cuándo puede contestar el conductor (Settings.offerTimeoutS). */
    expiresAt: Date,
    /** Minutos estimados del conductor al cliente cuando se le ofreció (para el aviso). */
    etaS: Number,
    respondedAt: Date,
    /** Sin respuesta = oferta pendiente. `cancelled`: el viaje se canceló mientras tanto. */
    response: { type: String, enum: ['accepted', 'rejected', 'timeout', 'cancelled'] },
  },
  { _id: false },
);

const EventSchema = new Schema(
  {
    type: { type: String, required: true },
    actor: String,
    payload: Schema.Types.Mixed,
    at: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

const RideSchema = new Schema(
  {
    customer: { type: Schema.Types.ObjectId, ref: 'Customer' },
    channel: { type: String, enum: ['whatsapp', 'phone'], default: 'whatsapp' },
    /** Pedidos por teléfono: quien llamó (no hay Customer de WhatsApp). Teléfono a 10 dígitos. */
    contact: {
      type: new Schema({ name: String, phone: String }, { _id: false }),
      default: undefined,
    },
    origin: { type: PlaceSchema, required: true },
    destination: PlaceSchema,
    distanceM: Number,
    durationS: Number,
    fareEstimate: Number,
    fareFinal: Number,
    /** Clave de Settings.paymentMethods (ej. "cash"); sin enum porque se pueden agregar métodos. */
    paymentMethod: String,
    status: { type: String, enum: RIDE_STATUSES, default: 'draft', index: true },
    statusTimes: { type: Map, of: Date, default: () => new Map() },
    driver: { type: Schema.Types.ObjectId, ref: 'Driver' },
    vehicle: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    offers: { type: [OfferSchema], default: [] },
    /**
     * true: el Dispatcher busca solo al siguiente conductor si uno rechaza, no contesta o suelta
     * el viaje. false: la operadora ofrece a mano.
     */
    autoDispatch: { type: Boolean, default: false },
    /** Inicio de la búsqueda actual: no se le vuelve a ofrecer a quien ya se le ofreció desde aquí. */
    dispatchStartedAt: Date,
    events: { type: [EventSchema], default: [] },
    nearNotified: { type: Boolean, default: false },
    rating: { type: Number, min: 1, max: 5 },
    notes: String,
  },
  { timestamps: true },
);
RideSchema.index({ createdAt: -1 });
RideSchema.index({ 'contact.phone': 1, createdAt: -1 });
RideSchema.index({ driver: 1, createdAt: -1 });
RideSchema.index({ 'offers.driver': 1, status: 1 });
cleanJSON(RideSchema);

export type RideDoc = InferSchemaType<typeof RideSchema>;
export const Ride = model('Ride', RideSchema);
