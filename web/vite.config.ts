import { defineConfig } from 'vite';
export default defineConfig({server:{host:'0.0.0.0',proxy:{'/health':'http://app:3000','/admit':'http://app:3000','/results':'http://app:3000','/qr':'http://app:3000'}}});
