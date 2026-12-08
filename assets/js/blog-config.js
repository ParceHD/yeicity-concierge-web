/* Conexión del blog y las reseñas con Firebase (Configuración del proyecto → Tus apps → web).
   Estos datos son PÚBLICOS: están pensados para ir en la web. La seguridad la dan las reglas de Firestore
   (ver _herramientas/firestore.rules): cualquiera lee lo publicado y solo la cuenta de la clienta puede escribir. */
window.BLOG_CONFIG = {
  firebase: {
    apiKey: 'AIzaSyCWbgZ7SgVw7-NPV5Udgon4nscy_nPhtTQ',
    authDomain: 'yeicityconcierge-a9fc8.firebaseapp.com',
    projectId: 'yeicityconcierge-a9fc8',
    storageBucket: 'yeicityconcierge-a9fc8.firebasestorage.app',
    messagingSenderId: '1012376719544',
    appId: '1:1012376719544:web:c7d71b647d4e495d7f644d'
  }
};
